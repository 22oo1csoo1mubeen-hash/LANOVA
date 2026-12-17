import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';

let bucket = null;
let bucketDb = null;

export function getGridFSBucket() {
  const db = mongoose.connection?.db;
  if (!db) {
    bucket = null;
    bucketDb = null;
    return null;
  }
  if (!bucket || bucketDb !== db) {
    bucket = new mongoose.mongo.GridFSBucket(db, {
      bucketName: 'uploads',
    });
    bucketDb = db;
  }
  return bucket;
}

/**
 * Persist an uploaded file from disk into MongoDB GridFS.
 * Ensures uploaded files survive server restarts and ephemeral cloud container rebuilds (like Render).
 */
export async function saveFileToGridFS(filename, localFilePath, mimeType) {
  try {
    const gfs = getGridFSBucket();
    if (!gfs || !fs.existsSync(localFilePath)) return false;

    return await new Promise((resolve, reject) => {
      const uploadStream = gfs.openUploadStream(filename, {
        contentType: mimeType || 'application/octet-stream',
      });
      const sourceStream = fs.createReadStream(localFilePath);

      sourceStream.on('error', reject);
      uploadStream.on('error', reject);
      uploadStream.on('finish', () => resolve(true));
      sourceStream.pipe(uploadStream);
    });
  } catch (err) {
    console.warn(`[GridFS] Failed to persist ${filename} to GridFS:`, err.message);
    return false;
  }
}

/**
 * Delete a file from MongoDB GridFS by its filename.
 */
export async function deleteFileFromGridFS(filename) {
  try {
    const gfs = getGridFSBucket();
    const db = mongoose.connection?.db;
    if (!gfs || !db) return false;

    const files = await gfs.find({ filename }).toArray();
    for (const file of files) {
      await gfs.delete(file._id);
      await db.collection('uploads.chunks').deleteMany({ files_id: file._id });
    }
    return true;
  } catch (err) {
    console.warn(`[GridFS] Failed to delete ${filename} from GridFS:`, err.message);
    return false;
  }
}

/**
 * Remove uploaded GridFS files older than maxAgeMs that are no longer referenced
 * by any Message or Conversation wallpaper (e.g., interrupted/abandoned uploads).
 */
export async function cleanupOrphanedGridFSFiles(maxAgeMs = 24 * 60 * 60 * 1000) {
  try {
    const gfs = getGridFSBucket();
    const db = mongoose.connection?.db;
    if (!gfs || !db) return 0;

    const cutoff = new Date(Date.now() - maxAgeMs);
    const oldFiles = await db
      .collection('uploads.files')
      .find({ uploadDate: { $lt: cutoff } })
      .project({ _id: 1, filename: 1 })
      .toArray();

    if (oldFiles.length === 0) return 0;

    const [msgRefs, convRefs] = await Promise.all([
      db
        .collection('messages')
        .find(
          { $or: [{ imageUrl: { $ne: null } }, { fileUrl: { $ne: null } }] },
          { projection: { imageUrl: 1, fileUrl: 1 } }
        )
        .toArray(),
      db
        .collection('conversations')
        .find({ 'wallpaper.url': { $ne: null } }, { projection: { 'wallpaper.url': 1 } })
        .toArray(),
    ]);

    const activeFilenames = new Set();
    for (const msg of msgRefs) {
      if (msg.imageUrl) activeFilenames.add(path.basename(msg.imageUrl.split('?')[0]));
      if (msg.fileUrl) activeFilenames.add(path.basename(msg.fileUrl.split('?')[0]));
    }
    for (const conv of convRefs) {
      if (conv.wallpaper?.url) {
        activeFilenames.add(path.basename(conv.wallpaper.url.split('?')[0]));
      }
    }

    let removedCount = 0;
    for (const file of oldFiles) {
      if (!activeFilenames.has(file.filename)) {
        await gfs.delete(file._id).catch(() => {});
        await db.collection('uploads.chunks').deleteMany({ files_id: file._id }).catch(() => {});
        removedCount += 1;
      }
    }

    if (removedCount > 0) {
      console.log(`[GridFS] Cleaned ${removedCount} orphaned upload(s) older than 24h`);
    }
    return removedCount;
  } catch (err) {
    console.warn('[GridFS] Orphan cleanup skipped:', err.message);
    return 0;
  }
}
