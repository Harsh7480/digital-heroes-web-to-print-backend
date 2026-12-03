const multer = require("multer");
const env = require("../config/env");

const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: env.maxUploadMb * 1024 * 1024,
    files: 10,
  },
});

const csvUpload = multer({
  storage,
  limits: {
    fileSize: Math.min(env.maxUploadMb, 20) * 1024 * 1024,
    files: 1,
  },
  fileFilter(req, file, callback) {
    const isCsv =
      file.mimetype === "text/csv" ||
      file.mimetype === "application/csv" ||
      file.mimetype === "application/vnd.ms-excel" ||
      /\.csv$/i.test(file.originalname);
    if (!isCsv) return callback(new Error("Only CSV files are accepted"));
    return callback(null, true);
  },
});

module.exports = {
  upload,
  csvUpload,
};
