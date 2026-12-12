import { strToU8, zipSync } from 'fflate';
import type { Paragraph } from '../viewer/reflow';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function xml(text: string): string {
  return text.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** A text-only WordprocessingML document. No embedded assets, macros, or external relationships. */
export function buildDocx(paragraphs: Paragraph[]): Uint8Array {
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const body = paragraphs.map(({ heading, text }) => {
    const properties = heading ? '<w:keepNext/><w:spacing w:before="240"/><w:outlineLvl w:val="0"/>' : '';
    const run = heading ? '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr>' : '';
    return '<w:p><w:pPr>' + properties + '</w:pPr><w:r>' + run +
      '<w:t xml:space="preserve">' + xml(text) + '</w:t></w:r></w:p>';
  }).join('');
  return zipSync({
    '[Content_Types].xml': strToU8(declaration +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="' + DOCX_MIME + '.main+xml"/></Types>'),
    '_rels/.rels': strToU8(declaration +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(declaration +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      body + '</w:body></w:document>'),
  });
}
