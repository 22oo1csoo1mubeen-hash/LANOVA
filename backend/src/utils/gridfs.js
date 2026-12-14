import mongoose from 'mongoose';
import fs from 'fs';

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
