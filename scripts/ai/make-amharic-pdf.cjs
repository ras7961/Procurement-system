/* eslint-disable -- manual fixture script (CommonJS, like tests/e2e/*.cjs), not part of the application */
// Stage 21: writes a SYNTHETIC Amharic PDF. Usage: node scripts/ai/make-amharic-pdf.cjs OUTPUT.pdf (the font has no Latin digits, so numbers in this sample render as blanks: a fixture limit, not an extractor defect).
const { PDFDocument } = require('pdf-lib'); const fontkit = require('@pdf-lib/fontkit'); const fs = require('fs');
(async () => { const doc = await PDFDocument.create(); doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(require('path').join(__dirname, '../../src/services/fonts/NotoSansEthiopic-ethiopic-400.woff')), { subset: false });
  const page = doc.addPage([595, 842]); const lines = ['የቴክኒክ ሀሳብ (ሰው ሰራሽ ናሙና)', 'የሕክምና መሳሪያዎችን በ45 ቀናት ውስጥ እናቀርባለን።', 'ለሁለት ዓመት ዋስትና እንሰጣለን።'];
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 780 - i * 24, size: 14, font })); fs.writeFileSync((process.argv[2] || 'amharic-proposal.pdf'), await doc.save()); console.log('ok'); })();
