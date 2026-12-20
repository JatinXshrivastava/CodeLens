import { jsPDF } from 'jspdf';

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function getScoreMeta(score) {
  if (score >= 80) return { label: 'Excellent', color: '#10b981' };
  if (score >= 60) return { label: 'Good', color: '#f59e0b' };
  if (score >= 40) return { label: 'Average', color: '#f97316' };
  return { label: 'Poor', color: '#ef4444' };
}

function getSeverityMeta(severity) {
  if (severity === 'high') return { label: 'HIGH', color: '#ef4444' };
  if (severity === 'low') return { label: 'LOW', color: '#3b82f6' };
  return { label: 'MEDIUM', color: '#f59e0b' };
}

function sanitizePdfFilename(filename) {
  const base = (filename || 'code')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `codelens-review-${base || 'code'}.pdf`;
}

function getPalette(darkMode) {
  if (darkMode) {
    return {
      pageBg: '#0b0b16',
      cardBg: '#131324',
      cardBorder: '#26263f',
      codeBg: '#090913',
      textPrimary: '#f1f5f9',
      textSecondary: '#cbd5e1',
      textMuted: '#8b95a7',
      brand: '#8b5cf6',
      bugCardBg: '#1d131a',
      bugBorder: '#47222b',
      suggestionCardBg: '#1e1912',
      suggestionBorder: '#4a3818',
      improvementCardBg: '#181429',
      improvementBorder: '#35285e',
      track: '#25253e',
      divider: '#222238',
      success: '#10b981',
      amber: '#f59e0b',
      red: '#ef4444',
      codeText: '#fcd34d',
    };
  }
  return {
    pageBg: '#f8fafc',
    cardBg: '#ffffff',
    cardBorder: '#e2e8f0',
    codeBg: '#fef3c7',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    brand: '#7c3aed',
    bugCardBg: '#fef2f2',
    bugBorder: '#fecaca',
    suggestionCardBg: '#fffbeb',
    suggestionBorder: '#fde68a',
    improvementCardBg: '#f5f3ff',
    improvementBorder: '#ddd6fe',
    track: '#e2e8f0',
    divider: '#e2e8f0',
    success: '#059669',
    amber: '#b45309',
    red: '#dc2626',
    codeText: '#78350f',
  };
}

/**
 * Draw a pill badge with exact horizontal and vertical text centering.
 */
function drawPill(doc, { x, y, w, h, text, bgHex, borderHex, textHex, fontSize = 7.5 }) {
  doc.setFillColor(...hexToRgb(bgHex));
  doc.setDrawColor(...hexToRgb(borderHex));
  doc.setLineWidth(0.3);
  doc.roundedRect(x, y, w, h, h / 2, h / 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(fontSize);
  doc.setTextColor(...hexToRgb(textHex));
  doc.text(text, x + w / 2, y + h / 2, { align: 'center', baseline: 'middle' });
}

export function exportReviewPdf({ result, filename, language, darkMode = true }) {
  const {
    bugs = [],
    suggestions = [],
    improvements = [],
    score,
    summary = '',
  } = result || {};

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();   // 210
  const pageHeight = doc.internal.pageSize.getHeight(); // 297
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;          // 180
  const bottomLimit = pageHeight - 16;
  const palette = getPalette(darkMode);
  const hasScore = typeof score === 'number' && Number.isFinite(score);
  const safeScore = hasScore ? Math.min(100, Math.max(0, Math.round(score))) : null;
  const scoreMeta = hasScore
    ? getScoreMeta(safeScore)
    : { label: 'Not available', color: palette.textMuted };

  const paintBackground = () => {
    doc.setFillColor(...hexToRgb(palette.pageBg));
    doc.rect(0, 0, pageWidth, pageHeight, 'F');
  };

  paintBackground();
  let y = margin;

  const ensureSpace = (neededHeight) => {
    if (y + neededHeight <= bottomLimit) return;
    doc.addPage();
    paintBackground();
    y = margin;
  };

  // ── Header Banner ──────────────────────────────────────────────────────────
  const headerH = 38;
  doc.setFillColor(...hexToRgb(palette.cardBg));
  doc.setDrawColor(...hexToRgb(palette.cardBorder));
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, y, contentWidth, headerH, 4, 4, 'FD');

  // Score circle (exact geometric center)
  const cx = margin + 19;
  const cy = y + 17;
  const r = 10.5;
  doc.setDrawColor(...hexToRgb(palette.track));
  doc.setLineWidth(2.4);
  doc.circle(cx, cy, r, 'S');

  // Colored score ring arc approximation (only for valid numeric scores)
  if (hasScore) {
    doc.setDrawColor(...hexToRgb(scoreMeta.color));
    doc.setLineWidth(2.4);
    doc.setLineCap('round');
    const arcSteps = Math.max(8, Math.round((safeScore / 100) * 120));
    const startAngle = -Math.PI / 2;
    const endAngle = startAngle + (safeScore / 100) * Math.PI * 2;
    if (safeScore > 0) {
      let prevX = cx + r * Math.cos(startAngle);
      let prevY = cy + r * Math.sin(startAngle);
      for (let i = 1; i <= arcSteps; i++) {
        const a = startAngle + ((endAngle - startAngle) * i) / arcSteps;
        const nx = cx + r * Math.cos(a);
        const ny = cy + r * Math.sin(a);
        doc.line(prevX, prevY, nx, ny);
        prevX = nx;
        prevY = ny;
      }
    }
    doc.setLineCap('butt');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(...hexToRgb(scoreMeta.color));
    doc.text(String(safeScore), cx, cy - 1.2, { align: 'center', baseline: 'middle' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...hexToRgb(palette.textMuted));
    doc.text('/ 100', cx, cy + 4.2, { align: 'center', baseline: 'middle' });
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...hexToRgb(palette.textMuted));
    doc.text('N/A', cx, cy, { align: 'center', baseline: 'middle' });
  }

  // Score label pill centered below ring
  const pillW = hasScore ? 20 : 24;
  drawPill(doc, {
    x: cx - pillW / 2,
    y: y + 29.5,
    w: pillW,
    h: 5.5,
    text: scoreMeta.label,
    bgHex: darkMode ? '#1e2030' : '#f1f5f9',
    borderHex: scoreMeta.color,
    textHex: scoreMeta.color,
    fontSize: hasScore ? 7 : 6.2,
  });

  // Right header metadata
  const textX = margin + 37;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...hexToRgb(palette.brand));
  doc.text('CODELENS AI  •  CODE REVIEW REPORT', textX, y + 8.5, { baseline: 'middle' });

  const generatedDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...hexToRgb(palette.textMuted));
  doc.text(generatedDate, margin + contentWidth - 6, y + 8.5, { align: 'right', baseline: 'middle' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...hexToRgb(palette.textPrimary));
  doc.text('Review Complete', textX, y + 16.5, { baseline: 'middle' });

  // Filename + language badge
  const displayFile = filename || 'untitled';
  doc.setFont('courier', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...hexToRgb(palette.textSecondary));
  const maxFileW = contentWidth - 70;
  const trimmedFile = doc.splitTextToSize(displayFile, maxFileW)[0] || displayFile;
  doc.text(trimmedFile, textX, y + 24, { baseline: 'middle' });

  if (language) {
    const fileWidth = doc.getTextWidth(trimmedFile);
    const langText = String(language);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    const langPillW = Math.max(12, doc.getTextWidth(langText) + 6);
    if (textX + fileWidth + 4 + langPillW <= margin + contentWidth - 5) {
      drawPill(doc, {
        x: textX + fileWidth + 3.5,
        y: y + 21.3,
        w: langPillW,
        h: 5.2,
        text: langText,
        bgHex: darkMode ? '#112925' : '#d1fae5',
        borderHex: palette.success,
        textHex: palette.success,
        fontSize: 7,
      });
    }
  }

  // Summary counts row
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...hexToRgb(palette.textMuted));
  const countLine = `${bugs.length} bug${bugs.length !== 1 ? 's' : ''}   •   ${suggestions.length} suggestion${suggestions.length !== 1 ? 's' : ''}   •   ${improvements.length} improvement${improvements.length !== 1 ? 's' : ''}${hasScore ? '' : '   •   Score not available'}`;
  doc.text(countLine, textX, y + 31.5, { baseline: 'middle' });

  y += headerH + 6;

  // ── AI Summary ─────────────────────────────────────────────────────────────
  if (summary && String(summary).trim()) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    const summaryLines = doc.splitTextToSize(String(summary).trim(), contentWidth - 14);
    const lineH = 4.8;
    const summaryH = 14 + summaryLines.length * lineH;

    ensureSpace(summaryH);
    doc.setFillColor(...hexToRgb(palette.cardBg));
    doc.setDrawColor(...hexToRgb(palette.cardBorder));
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, y, contentWidth, summaryH, 3.5, 3.5, 'FD');

    // Left accent bar
    doc.setFillColor(...hexToRgb(palette.brand));
    doc.roundedRect(margin, y, 1.8, summaryH, 0.9, 0.9, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...hexToRgb(palette.textMuted));
    doc.text(hasScore ? 'AI SUMMARY' : 'ANALYSIS SUMMARY', margin + 7, y + 6.5, { baseline: 'middle' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(...hexToRgb(palette.textSecondary));
    doc.text(summaryLines, margin + 7, y + 12.5, { lineHeightFactor: 1.4 });

    y += summaryH + 6;
  }

  // ── Section Header Helper ──────────────────────────────────────────────────
  const drawSectionHeader = (title, count, accentHex, minBodyHeight = 14) => {
    ensureSpace(12 + minBodyHeight);
    doc.setFillColor(...hexToRgb(palette.cardBg));
    doc.setDrawColor(...hexToRgb(palette.cardBorder));
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, y, contentWidth, 9.5, 2.5, 2.5, 'FD');

    doc.setFillColor(...hexToRgb(accentHex));
    doc.circle(margin + 5.5, y + 4.75, 1.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...hexToRgb(palette.textPrimary));
    doc.text(title, margin + 10, y + 4.75, { baseline: 'middle' });

    const countText = String(count);
    const titleW = doc.getTextWidth(title);
    drawPill(doc, {
      x: margin + 10 + titleW + 3,
      y: y + 2.35,
      w: Math.max(7, doc.getTextWidth(countText) + 4),
      h: 4.8,
      text: countText,
      bgHex: darkMode ? '#1c1d30' : '#f1f5f9',
      borderHex: accentHex,
      textHex: accentHex,
      fontSize: 7,
    });

    y += 12;
  };

  // ── Empty Note Helper ──────────────────────────────────────────────────────
  const drawEmptyNote = (text) => {
    ensureSpace(12);
    doc.setFillColor(...hexToRgb(palette.cardBg));
    doc.setDrawColor(...hexToRgb(palette.cardBorder));
    doc.setLineWidth(0.25);
    doc.roundedRect(margin, y, contentWidth, 10, 2.5, 2.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...hexToRgb(palette.success));
    doc.text(text, margin + 5, y + 5, { baseline: 'middle' });
    y += 13;
  };

  // ── Bugs Section ───────────────────────────────────────────────────────────
  drawSectionHeader('Bugs Detected', bugs.length, palette.red);
  if (bugs.length === 0) {
    drawEmptyNote('No bugs detected — great job!');
  } else {
    bugs.forEach((bug) => {
      const sev = getSeverityMeta(bug?.severity);
      const pillWidth = 17;
      const textMaxW = contentWidth - 12 - pillWidth - 4;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      const descLines = doc.splitTextToSize(String(bug?.description || ''), textMaxW);
      const hasLine = bug?.line !== null && bug?.line !== undefined && bug?.line !== '';
      const lineOffset = hasLine ? 5.2 : 0;
      const cardH = Math.max(13, 7.5 + lineOffset + descLines.length * 4.5);

      ensureSpace(cardH + 2.5);
      doc.setFillColor(...hexToRgb(palette.bugCardBg));
      doc.setDrawColor(...hexToRgb(palette.bugBorder));
      doc.setLineWidth(0.3);
      doc.roundedRect(margin, y, contentWidth, cardH, 2.5, 2.5, 'FD');

      let innerY = y + 5.5;
      if (hasLine) {
        doc.setFont('courier', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(...hexToRgb(palette.red));
        doc.text(`Line ${bug.line}`, margin + 5.5, innerY, { baseline: 'middle' });
        innerY += 5.2;
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      doc.setTextColor(...hexToRgb(palette.textPrimary));
      doc.text(descLines, margin + 5.5, innerY + 1.2, { lineHeightFactor: 1.38 });

      drawPill(doc, {
        x: margin + contentWidth - pillWidth - 4.5,
        y: y + 3.8,
        w: pillWidth,
        h: 5.2,
        text: sev.label,
        bgHex: darkMode ? '#181a2c' : '#ffffff',
        borderHex: sev.color,
        textHex: sev.color,
        fontSize: 6.5,
      });

      y += cardH + 3;
    });
  }

  y += 3;

  // ── Suggestions Section ────────────────────────────────────────────────────
  drawSectionHeader('Suggestions', suggestions.length, palette.amber);
  if (suggestions.length === 0) {
    drawEmptyNote('No suggestions — code looks solid!');
  } else {
    suggestions.forEach((s) => {
      const textMaxW = contentWidth - 11;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      const descLines = doc.splitTextToSize(String(s?.description || ''), textMaxW);
      const hasExample = typeof s?.example === 'string' && s.example.trim().length > 0;
      let exampleLines = [];
      let codeBoxH = 0;

      if (hasExample) {
        doc.setFont('courier', 'normal');
        doc.setFontSize(8);
        exampleLines = doc.splitTextToSize(s.example.trim(), textMaxW - 6);
        codeBoxH = 5.5 + exampleLines.length * 3.8;
      }

      const cardH = 8 + descLines.length * 4.5 + (hasExample ? codeBoxH + 3.5 : 0);
      ensureSpace(cardH + 2.5);

      doc.setFillColor(...hexToRgb(palette.suggestionCardBg));
      doc.setDrawColor(...hexToRgb(palette.suggestionBorder));
      doc.setLineWidth(0.3);
      doc.roundedRect(margin, y, contentWidth, cardH, 2.5, 2.5, 'FD');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      doc.setTextColor(...hexToRgb(palette.textPrimary));
      doc.text(descLines, margin + 5.5, y + 6.2, { lineHeightFactor: 1.38 });

      if (hasExample) {
        const codeY = y + 6.2 + descLines.length * 4.5 + 1;
        doc.setFillColor(...hexToRgb(palette.codeBg));
        doc.setDrawColor(...hexToRgb(palette.suggestionBorder));
        doc.setLineWidth(0.2);
        doc.roundedRect(margin + 5, codeY, contentWidth - 10, codeBoxH, 1.8, 1.8, 'FD');

        doc.setFont('courier', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(...hexToRgb(palette.codeText));
        doc.text(exampleLines, margin + 8, codeY + 4.2, { lineHeightFactor: 1.32 });
      }

      y += cardH + 3;
    });
  }

  y += 3;

  // ── Improvements Section ───────────────────────────────────────────────────
  drawSectionHeader('Improvements', improvements.length, palette.brand);
  if (improvements.length === 0) {
    drawEmptyNote('No improvements needed — excellent code!');
  } else {
    improvements.forEach((imp) => {
      const textMaxW = contentWidth - 15;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      const descLines = doc.splitTextToSize(String(imp?.description || ''), textMaxW);
      const cardH = Math.max(11, 6.5 + descLines.length * 4.5);

      ensureSpace(cardH + 2.5);
      doc.setFillColor(...hexToRgb(palette.improvementCardBg));
      doc.setDrawColor(...hexToRgb(palette.improvementBorder));
      doc.setLineWidth(0.3);
      doc.roundedRect(margin, y, contentWidth, cardH, 2.5, 2.5, 'FD');

      doc.setFillColor(...hexToRgb(palette.brand));
      doc.circle(margin + 5.5, y + 6, 1.1, 'F');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.2);
      doc.setTextColor(...hexToRgb(palette.textPrimary));
      doc.text(descLines, margin + 9.5, y + 6.4, { lineHeightFactor: 1.38 });

      y += cardH + 3;
    });
  }

  // ── Footer on Every Page ───────────────────────────────────────────────────
  const totalPages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...hexToRgb(palette.divider));
    doc.setLineWidth(0.25);
    doc.line(margin, pageHeight - 11, pageWidth - margin, pageHeight - 11);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...hexToRgb(palette.textMuted));
    doc.text('Generated by CodeLens AI', margin, pageHeight - 6.5, { baseline: 'middle' });
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, pageHeight - 6.5, {
      align: 'right',
      baseline: 'middle',
    });
  }

  doc.save(sanitizePdfFilename(filename));
}
