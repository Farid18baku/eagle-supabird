'use strict';
// Which of the selected Eagle items SupaBird can take.

const TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
};
const MAX_FILES = 20;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // SupaBird: each image must be under this
const MAX_VIDEO_BYTES = 512 * 1024 * 1024;

function mb(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Turns an Eagle item into {name, path, filename, size, contentType, isVideo, problem}. */
function describeItem(item) {
  const ext = String(item.ext || '').toLowerCase();
  const contentType = TYPES[ext];
  const isVideo = !!contentType && contentType.startsWith('video/');
  const file = {
    name: item.name || 'Untitled',
    path: item.filePath,
    filename: `${item.name || 'file'}.${ext}`.replace(/["\r\n\\/]/g, '_').slice(-180),
    size: item.size || 0,
    contentType,
    isVideo,
    preview: item.thumbnailURL || (isVideo ? '' : item.fileURL || ''),
    fileURL: item.fileURL || '',
    problem: '',
  };
  if (!contentType) {
    file.problem = `.${ext || '?'} files aren't accepted. Use PNG, JPEG, GIF, WebP, MP4 or MOV.`;
  } else if (!file.path) {
    file.problem = "Eagle didn't give a file path for this item.";
  } else if (!isVideo && file.size >= MAX_IMAGE_BYTES) {
    file.problem = `This image is ${mb(file.size)}. Images must be under 15 MB.`;
  } else if (isVideo && file.size > MAX_VIDEO_BYTES) {
    file.problem = `This video is ${mb(file.size)}. The limit is 512 MB.`;
  }
  return file;
}

module.exports = { TYPES, MAX_FILES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, describeItem, mb };
