import { AlignmentType, BorderStyle, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TabStopType, TextRun } from 'docx';
import { finalText } from './score.ts';
import type { Application } from './types.ts';

type Job = { title: string; employer: string; place: string; dates: string; bullets: string[] };
export type Resume = { name: string; contact: string; summary: string | null; skills: string[]; jobs: Job[]; education: string[]; certifications: string[] };

/** Employers, titles, dates and education come straight from the profile. The AI only writes bullets. */
export function buildResume(app: Application): Resume {
  const p = app.profile;
  const bullets = app.bullets ?? [];
  const wanted = new Set((app.match?.matches ?? []).filter(m => m.strength !== 'missing').flatMap(m => m.factIds));
  const first = (s: string) => (wanted.has(`skill:${s}`) ? 0 : 1);
  return {
    name: p.contact.name,
    contact: [p.contact.location, p.contact.phone, p.contact.email, ...p.contact.links].filter(Boolean).join(' | '),
    summary: p.summary,
    skills: [...p.skills].sort((a, b) => first(a) - first(b)),
    jobs: p.experiences.map(e => ({
      title: e.title, employer: e.employer, place: e.location ?? '', dates: [e.start, e.end].filter(Boolean).join(' - '),
      bullets: [
        ...e.bullets.map(b => { const r = bullets.find(x => x.originalId === b.id); return r ? finalText(r) : b.text; }),
        ...bullets.filter(b => !b.originalId && b.experienceId === e.id).map(finalText),
      ].filter(t => t !== null),
    })),
    education: p.education,
    certifications: p.certifications,
  };
}

export function toDocx(r: Resume): Promise<Buffer> {
  const heading = (text: string) => new Paragraph({
    heading: HeadingLevel.HEADING_1, keepNext: true, spacing: { before: 200, after: 80 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '888888', space: 2 } }, children: [new TextRun(text)],
  });
  const line = (text: string) => new Paragraph({ spacing: { after: 60 }, children: [new TextRun(text)] });
  const doc = new Document({
    creator: r.name, title: `${r.name} - Resume`,
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 21 } },
        title: { run: { font: 'Calibri', size: 34, bold: true, color: '000000' }, paragraph: { alignment: AlignmentType.CENTER } },
        heading1: { run: { font: 'Calibri', size: 24, bold: true, color: '000000' } },
      },
    },
    numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '\u2022', style: { paragraph: { indent: { left: 360, hanging: 200 } } } }] }] },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 900, bottom: 900, left: 1000, right: 1000 } } },
      children: [
        new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(r.name)] }),
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 80 }, children: [new TextRun(r.contact)] }),
        ...(r.summary ? [heading('Summary'), line(r.summary)] : []),
        ...(r.skills.length ? [heading('Skills'), line(r.skills.join(', '))] : []),
        heading('Experience'),
        ...r.jobs.flatMap(j => [
          new Paragraph({
            keepNext: true, spacing: { before: 100 }, tabStops: [{ type: TabStopType.RIGHT, position: 10240 }],
            children: [new TextRun({ text: j.title, bold: true }), new TextRun({ text: `\t${j.dates}` })],
          }),
          new Paragraph({ keepNext: j.bullets.length > 0, spacing: { after: 40 }, children: [new TextRun({ text: [j.employer, j.place].filter(Boolean).join(', '), italics: true })] }),
          ...j.bullets.map(t => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 40 }, children: [new TextRun(t)] })),
        ]),
        ...(r.education.length ? [heading('Education'), ...r.education.map(line)] : []),
        ...(r.certifications.length ? [heading('Certifications'), ...r.certifications.map(line)] : []),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The iPhone turns this into a PDF with selectable text. */
export function toHtml(r: Resume): string {
  const section = (title: string, body: string) => (body ? `<h2>${title}</h2>${body}` : '');
  const lines = (list: string[]) => list.map(s => `<p>${esc(s)}</p>`).join('');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(r.name)}</title><style>
@page { size: letter; margin: 0.65in; }
body { font: 10.5pt/1.35 Helvetica, Arial, sans-serif; color: #000; margin: 0; }
h1 { font-size: 17pt; text-align: center; margin: 0; } .contact { text-align: center; margin: 2pt 0 6pt; }
h2 { font-size: 12pt; border-bottom: 1px solid #888; margin: 10pt 0 4pt; break-after: avoid; }
p { margin: 0 0 3pt; } ul { margin: 2pt 0 6pt; padding-left: 15pt; } li { margin-bottom: 2pt; break-inside: avoid; }
.job { break-after: avoid; margin: 5pt 0 0; } .place { font-style: italic; break-after: avoid; }
</style></head><body><h1>${esc(r.name)}</h1><p class="contact">${esc(r.contact)}</p>
${section('Summary', r.summary ? lines([r.summary]) : '')}
${section('Skills', r.skills.length ? lines([r.skills.join(', ')]) : '')}
${section('Experience', r.jobs.map(j => `<p class="job"><b>${esc(j.title)}</b>${j.dates ? ` | ${esc(j.dates)}` : ''}</p><p class="place">${esc([j.employer, j.place].filter(Boolean).join(', '))}</p>${j.bullets.length ? `<ul>${j.bullets.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}`).join(''))}
${section('Education', lines(r.education))}
${section('Certifications', lines(r.certifications))}
</body></html>`;
}
