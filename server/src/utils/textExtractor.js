const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");

/**
 * Extracts plain text from an uploaded file buffer, based on its mimetype
 * (and falling back to the original filename's extension if mimetype is
 * generic, as browsers sometimes send application/octet-stream).
 *
 * @param {Buffer} buffer
 * @param {string} mimetype
 * @param {string} originalName
 * @returns {Promise<string>}
 */
async function extractText(buffer, mimetype, originalName = "") {
  const lowerName = originalName.toLowerCase();

  if (mimetype === "application/pdf" || lowerName.endsWith(".pdf")) {
    const data = await pdfParse(buffer);
    return data.text;
  }

  if (
    mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lowerName.endsWith(".docx")
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value;
  }

  if (mimetype === "text/plain" || lowerName.endsWith(".txt")) {
    return buffer.toString("utf-8");
  }

  throw new Error(
    `Unsupported file type "${mimetype || lowerName}". Supported: PDF, DOCX, TXT.`
  );
}

module.exports = { extractText };