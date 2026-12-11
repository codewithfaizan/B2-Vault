/**
 * Minimal, dependency-free PDF writer for reproducible test fixtures.
 * Produces structurally valid PDFs (correct xref offsets) using the standard Helvetica fonts.
 */

export interface PdfLine {
  text: string;
  size?: number;
  bold?: boolean;
  /** Extra vertical space before this line, in points. */
  gap?: number;
}

function escapePdfString(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function assemble(objects: string[], trailerExtra = ""): Uint8Array {
  let out = "%PDF-1.4\n%âãÏÓ\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}

function stream(content: string, dict = ""): string {
  return `<< /Length ${Buffer.byteLength(content, "latin1")} ${dict}>>\nstream\n${content}\nendstream`;
}

/** Text PDF: one array of lines per page. */
export function textPdf(pages: PdfLine[][], opts: { title?: string } = {}): Uint8Array {
  const objects: string[] = [];
  const pageObjIds: number[] = [];
  // 1 catalog, 2 pages, 3 F1, 4 F2, 5 info, then (page, content) pairs
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(""); // placeholder for Pages
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  objects.push(`<< /Title (${escapePdfString(opts.title ?? "Test document")}) /Producer (pdf-factory) >>`);
  for (const lines of pages) {
    let y = 750;
    const ops: string[] = [];
    for (const line of lines) {
      const size = line.size ?? 11;
      y -= (line.gap ?? 0) + size * 1.45;
      ops.push(
        `BT /${line.bold ? "F2" : "F1"} ${size} Tf 72 ${y.toFixed(1)} Td (${escapePdfString(line.text)}) Tj ET`,
      );
    }
    const pageId = objects.length + 1;
    const contentId = pageId + 1;
    pageObjIds.push(pageId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    objects.push(stream(ops.join("\n")));
  }
  objects[1] = `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>`;
  return assemble(objects, "/Info 5 0 R ");
}

/** A PDF whose only content is a full-page image (no text layer), like a scan. */
export function scannedPdf(pageCount = 2): Uint8Array {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const image = "\u0000ÿÿ\u0000";
  objects.push(
    stream(
      image,
      "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 ",
    ),
  );
  const kids: number[] = [];
  for (let i = 0; i < pageCount; i++) {
    const pageId = objects.length + 1;
    kids.push(pageId);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`,
    );
    objects.push(stream("q 612 0 0 792 0 0 cm /Im1 Do Q"));
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  return assemble(objects);
}

/** Password-protected PDF (Standard security handler with a non-empty user password). */
export function encryptedPdf(): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>",
    stream("BT /F1 12 Tf 72 700 Td (secret) Tj ET"),
    `<< /Filter /Standard /V 1 /R 2 /O <${"ab".repeat(32)}> /U <${"cd".repeat(32)}> /P -44 >>`,
  ];
  return assemble(objects, `/Encrypt 5 0 R /ID [<${"01".repeat(16)}> <${"01".repeat(16)}>] `);
}

export function corruptPdf(): Uint8Array {
  const garbage = Array.from({ length: 2048 }, (_, i) => String.fromCharCode((i * 37 + 11) % 256)).join("");
  return new Uint8Array(Buffer.from(`%PDF-1.7\n${garbage}`, "latin1"));
}

/** A small, realistic study PDF: headings at larger sizes, body paragraphs, running footer. */
export function studyGuidePdf(): Uint8Array {
  const footer = (n: number): PdfLine => ({ text: `Physics Study Guide - page ${n}`, size: 8, gap: 30 });
  return textPdf(
    [
      [
        { text: "Chapter 1 Thermodynamics", size: 20, bold: true },
        { text: "1.1 The First Law", size: 14, bold: true, gap: 6 },
        { text: "The first law of thermodynamics states that energy is conserved." },
        { text: "The change in internal energy equals heat added minus work done by the system." },
        { text: "1.2 Entropy", size: 14, bold: true, gap: 6 },
        { text: "Entropy measures the number of microscopic configurations of a system." },
        { text: "In an isolated system entropy never decreases over time." },
        footer(1),
      ],
      [
        { text: "Chapter 2 Kinematics", size: 20, bold: true },
        { text: "Velocity is the rate of change of displacement with respect to time." },
        { text: "Acceleration is the rate of change of velocity. Projectile motion combines both." },
        footer(2),
      ],
      [
        { text: "Chapter 3 Waves", size: 20, bold: true },
        {
          text: "A wave transfers energy without transferring matter. Wavelength times frequency gives speed.",
        },
        footer(3),
      ],
    ],
    { title: "Physics Study Guide" },
  );
}
