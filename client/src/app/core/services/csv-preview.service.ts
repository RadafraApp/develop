import { Injectable, signal } from '@angular/core';

export interface CsvPreviewData {
  fileName: string;
  headers: string[];
  rows: string[][];
  inconsistentRows: number;
}

@Injectable({ providedIn: 'root' })
export class CsvPreviewService {
  readonly preview = signal<CsvPreviewData | null>(null);
  readonly images = signal<File[]>([]);

  setPreview(preview: CsvPreviewData): void {
    this.preview.set(preview);
    this.images.set([]);
  }

  setImages(images: File[]): void {
    this.images.set(images);
  }

  async parseFile(file: File): Promise<CsvPreviewData> {
    if (!file.name.toLowerCase().endsWith('.csv')) {
      throw new Error('Selecciona un archivo con extensión .csv.');
    }

    const contents = (await file.text()).replace(/^\uFEFF/, '');
    const parsed = this.parseCsv(contents, this.detectDelimiter(contents));

    if (parsed.unclosedQuote) {
      throw new Error('El archivo contiene comillas sin cerrar. Revisa el formato del CSV.');
    }

    const records = parsed.rows.filter((row) => row.some((cell) => cell.trim() !== ''));
    const headers = records.shift()?.map((header) => header.trim()) ?? [];

    if (headers.length === 0 || headers.every((header) => !header)) {
      throw new Error('El archivo está vacío o no contiene encabezados.');
    }

    const rows = records.filter((row) => row.length > 0);
    const inconsistentRows = rows.filter((row) => row.length !== headers.length).length;
    const fieldCount = rows.reduce((count, row) => Math.max(count, row.length), headers.length);
    const allHeaders = [...headers];
    while (allHeaders.length < fieldCount) {
      allHeaders.push('');
    }

    return { fileName: file.name, headers: allHeaders, rows, inconsistentRows };
  }

  private detectDelimiter(contents: string): string {
    const firstLine = contents.split(/\r?\n/, 1)[0] ?? '';
    const counts = new Map<string, number>([[',', 0], [';', 0], ['\t', 0]]);
    let insideQuotes = false;

    for (let index = 0; index < firstLine.length; index += 1) {
      const character = firstLine[index];
      if (character === '"') {
        if (insideQuotes && firstLine[index + 1] === '"') {
          index += 1;
        } else {
          insideQuotes = !insideQuotes;
        }
      } else if (!insideQuotes && counts.has(character)) {
        counts.set(character, counts.get(character)! + 1);
      }
    }

    return [...counts].sort((a, b) => b[1] - a[1])[0][0];
  }

  private parseCsv(contents: string, delimiter: string): { rows: string[][]; unclosedQuote: boolean } {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = '';
    let insideQuotes = false;

    for (let index = 0; index < contents.length; index += 1) {
      const character = contents[index];

      if (insideQuotes) {
        if (character === '"' && contents[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else if (character === '"') {
          insideQuotes = false;
        } else {
          cell += character;
        }
      } else if (character === '"' && cell.length === 0) {
        insideQuotes = true;
      } else if (character === delimiter) {
        row.push(cell);
        cell = '';
      } else if (character === '\n' || character === '\r') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
        if (character === '\r' && contents[index + 1] === '\n') {
          index += 1;
        }
      } else {
        cell += character;
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }

    return { rows, unclosedQuote: insideQuotes };
  }
}
