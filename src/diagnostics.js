// Only emit application constants and known codes. Driver messages can contain credentials.
const codes = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  '28P01', '3D000', '53300', '57P01', '57P03', '57014']);

function reportFailure(operation, error) {
  console.error(operation, codes.has(error?.code) ? error.code : 'unclassified error');
}

module.exports = { reportFailure };
