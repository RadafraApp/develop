import { Component, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { CsvPreviewService } from '../../../core/services/csv-preview.service';
import { ProductService } from '../../../core/services/product.service';

type ProductCsvField =
  | 'name'
  | 'image'
  | 'startingPrice'
  | 'publisher'
  | 'collection'
  | 'equipo'
  | 'tipoCromo'
  | 'isNumbered'
  | 'numbering'
  | 'auctionEndTime';

interface PreparedProduct {
  rowIndex: number;
  image: File;
  values: {
    name: string;
    startingPrice: string;
    publisher: string;
    collection: string;
    equipo: string;
    tipoCromo: string;
    isNumbered: boolean;
    numbering: string;
    auctionEndTime: string;
  };
}

interface RowError {
  row: number;
  message: string;
}

const FIELD_ALIASES: Record<ProductCsvField, string[]> = {
  name: ['name', 'nombre del producto'],
  image: ['image', 'imagen', 'archivo de imagen'],
  startingPrice: ['startingPrice', 'precio inicial de la puja (€)', 'precio inicial'],
  publisher: ['publisher', 'editorial'],
  collection: ['collection', 'colección'],
  equipo: ['equipo'],
  tipoCromo: ['tipoCromo', 'tipo de cromo'],
  isNumbered: ['isNumbered', 'es numerada'],
  numbering: ['numbering', 'numeración'],
  auctionEndTime: ['auctionEndTime', 'fin de la subasta'],
};

const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

@Component({
  selector: 'app-csv-preview',
  imports: [RouterLink],
  templateUrl: './csv-preview.component.html',
  styleUrl: './csv-preview.component.css',
})
export class CsvPreviewComponent {
  private readonly csvPreviewService = inject(CsvPreviewService);
  private readonly productService = inject(ProductService);

  readonly preview = this.csvPreviewService.preview;
  readonly images = this.csvPreviewService.images;
  readonly csvError = signal<string | null>(null);
  readonly isImporting = signal(false);
  readonly importProgress = signal(0);
  readonly importedRows = signal(new Set<number>());
  readonly validationErrors = signal<RowError[]>([]);
  readonly importErrors = signal<RowError[]>([]);
  readonly importMessage = signal<string | null>(null);
  readonly page = signal(1);
  readonly pageSize = signal(25);
  readonly pageSizeOptions = [10, 25, 50, 100];
  readonly imageColumnIndex = computed(() => this.columnIndex('image'));
  readonly matchingImageCount = computed(() => {
    const data = this.preview();
    const column = this.imageColumnIndex();
    if (!data || column < 0) {
      return 0;
    }

    const uploadedNames = new Set(this.images().map((file) => file.name.toLowerCase()));
    return data.rows.filter((row) => {
      const fileName = this.fileNameFromCell(row[column] ?? '');
      return fileName !== '' && uploadedNames.has(fileName.toLowerCase());
    }).length;
  });
  readonly pendingImageCount = computed(() => {
    const data = this.preview();
    const column = this.imageColumnIndex();
    if (!data || column < 0) {
      return 0;
    }

    const uploadedNames = new Set(this.images().map((file) => file.name.toLowerCase()));
    return data.rows.filter((row) => {
      const fileName = this.fileNameFromCell(row[column] ?? '');
      return fileName !== '' && !uploadedNames.has(fileName.toLowerCase());
    }).length;
  });
  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil((this.preview()?.rows.length ?? 0) / this.pageSize())),
  );
  readonly visibleRows = computed(() => {
    const rows = this.preview()?.rows ?? [];
    const start = (this.page() - 1) * this.pageSize();
    return rows.slice(start, start + this.pageSize());
  });
  readonly firstVisibleRow = computed(() =>
    this.preview()?.rows.length ? (this.page() - 1) * this.pageSize() + 1 : 0,
  );
  readonly lastVisibleRow = computed(() =>
    Math.min(this.page() * this.pageSize(), this.preview()?.rows.length ?? 0),
  );

  goToPage(page: number): void {
    this.page.set(Math.min(Math.max(page, 1), this.totalPages()));
  }

  changePageSize(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.pageSize.set(Number(select.value));
    this.page.set(1);
  }

  async onCsvSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    this.csvError.set(null);

    if (!file) {
      return;
    }

    try {
      this.csvPreviewService.setPreview(await this.csvPreviewService.parseFile(file));
      this.page.set(1);
      this.resetImportState();
    } catch (error) {
      this.csvError.set(
        error instanceof Error ? error.message : 'No se pudo leer el archivo CSV. Inténtalo de nuevo.',
      );
    }
  }

  onImagesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.csvPreviewService.setImages(Array.from(input.files ?? []));
    input.value = '';
    this.validationErrors.set([]);
    this.importMessage.set(null);
  }

  imageStatus(row: string[]): string {
    const column = this.imageColumnIndex();
    if (column < 0) {
      return 'El CSV no tiene columna image';
    }

    const fileName = this.fileNameFromCell(row[column] ?? '');
    if (!fileName) {
      return 'Sin archivo indicado';
    }
    if (this.images().some((file) => file.name.toLowerCase() === fileName.toLowerCase())) {
      return 'Archivo seleccionado';
    }
    return this.images().length > 0 ? 'No se encontró el archivo' : 'Pendiente de seleccionar';
  }

  importStatus(rowIndex: number): string {
    if (this.importedRows().has(rowIndex)) {
      return 'Producto creado';
    }
    if (this.importErrors().some((error) => error.row === rowIndex + 2)) {
      return 'Error al crear';
    }
    return 'Pendiente';
  }

  async importProducts(): Promise<void> {
    const data = this.preview();
    if (!data || this.isImporting()) {
      return;
    }

    this.validationErrors.set([]);
    this.importErrors.set([]);
    this.importMessage.set(null);

    const missingColumns = (Object.keys(FIELD_ALIASES) as ProductCsvField[])
      .filter((field) => this.columnIndex(field) < 0);
    if (missingColumns.length > 0) {
      this.validationErrors.set([
        {
          row: 1,
          message: `Faltan columnas requeridas: ${missingColumns.join(', ')}. Descarga y usa la plantilla CSV.`,
        },
      ]);
      return;
    }

    const prepared: PreparedProduct[] = [];
    const errors: RowError[] = [];
    data.rows.forEach((row, rowIndex) => {
      const result = this.prepareProduct(row, rowIndex);
      if (result.errors.length > 0) {
        errors.push({ row: rowIndex + 2, message: result.errors.join(' ') });
      } else if (result.product) {
        prepared.push(result.product);
      }
    });

    if (errors.length > 0) {
      this.validationErrors.set(errors);
      return;
    }

    const previouslyImported = this.importedRows().size;
    this.isImporting.set(true);
    this.importProgress.set(0);

    for (const product of prepared) {
      if (this.importedRows().has(product.rowIndex)) {
        continue;
      }

      try {
        await firstValueFrom(this.productService.createProduct(this.toFormData(product)));
        this.importedRows.update((rows) => new Set([...rows, product.rowIndex]));
      } catch (error) {
        this.importErrors.update((rows) => [
          ...rows,
          { row: product.rowIndex + 2, message: this.getRequestError(error) },
        ]);
      }
      this.importProgress.update((count) => count + 1);
    }

    this.isImporting.set(false);
    const created = this.importedRows().size - previouslyImported;
    const failures = this.importErrors().length;
    this.importMessage.set(
      failures === 0
        ? `Se crearon ${created} producto(s) correctamente.`
        : `Se crearon ${created} producto(s). ${failures} fila(s) fallaron; puedes corregirlas y volver a intentarlo.`,
    );
  }

  private fileNameFromCell(value: string): string {
    return value.trim().split(/[\\/]/).pop() ?? '';
  }

  private columnIndex(field: ProductCsvField): number {
    const headers = this.preview()?.headers ?? [];
    const aliases = FIELD_ALIASES[field].map((alias) => this.normalizeHeader(alias));
    return headers.findIndex((header) => aliases.includes(this.normalizeHeader(header)));
  }

  private normalizeHeader(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]/g, '');
  }

  private prepareProduct(
    row: string[],
    rowIndex: number,
  ): { product?: PreparedProduct; errors: string[] } {
    const errors: string[] = [];
    const read = (field: ProductCsvField) => (row[this.columnIndex(field)] ?? '').trim();
    const name = read('name');
    const imageName = this.fileNameFromCell(read('image'));
    const priceText = read('startingPrice').replace(',', '.');
    const publisher = read('publisher');
    const collection = read('collection');
    const equipo = read('equipo');
    const tipoCromo = read('tipoCromo');
    const isNumbered = this.parseBoolean(read('isNumbered'));
    const numbering = read('numbering');
    const auctionEndTime = read('auctionEndTime');

    const image = this.images().find((file) => file.name.toLowerCase() === imageName.toLowerCase());
    if (!name) errors.push('Falta el nombre.');
    if (name.length > 200) errors.push('El nombre supera 200 caracteres.');
    if (!imageName) errors.push('Falta el nombre del archivo en la columna image.');
    if (!image) {
      errors.push(`No se seleccionó la imagen "${imageName || '(vacía)'}".`);
    } else {
      const extension = image.name.slice(image.name.lastIndexOf('.')).toLowerCase();
      if (!ALLOWED_IMAGE_EXTENSIONS.has(extension)) errors.push(`Formato de imagen no permitido: ${image.name}.`);
      if (image.size > MAX_IMAGE_BYTES) errors.push(`${image.name} supera el límite de 5 MB.`);
    }

    if (!/^\d+([.,]\d{1,2})?$/.test(read('startingPrice'))) {
      errors.push('El precio debe ser un número con hasta dos decimales.');
    } else {
      const price = Number(priceText);
      if (price < 0 || price > 1_000_000) errors.push('El precio debe estar entre 0 y 1.000.000.');
    }

    if (!auctionEndTime || Number.isNaN(new Date(auctionEndTime).getTime())) {
      errors.push('La fecha debe tener formato AAAA-MM-DDTHH:mm.');
    }
    if (isNumbered === null) errors.push('Es numerada debe ser true o false.');
    if (isNumbered && !numbering) errors.push('Falta la numeración para un producto numerado.');
    if (numbering.length > 100) errors.push('La numeración supera 100 caracteres.');
    for (const [field, value] of Object.entries({ publisher, collection, equipo, tipoCromo })) {
      if (value.length > 200) errors.push(`${field} supera 200 caracteres.`);
    }

    if (errors.length > 0 || !image || isNumbered === null) {
      return { errors };
    }

    return {
      errors,
      product: {
        rowIndex,
        image,
        values: {
          name,
          startingPrice: priceText,
          publisher,
          collection,
          equipo,
          tipoCromo,
          isNumbered,
          numbering,
          auctionEndTime: new Date(auctionEndTime).toISOString(),
        },
      },
    };
  }

  private parseBoolean(value: string): boolean | null {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'si', 'sí'].includes(normalized)) return true;
    if (['false', '0', 'no', ''].includes(normalized)) return false;
    return null;
  }

  private toFormData(product: PreparedProduct): FormData {
    const formData = new FormData();
    for (const [key, value] of Object.entries(product.values)) {
      formData.append(key, String(value));
    }
    formData.append('image', product.image, product.image.name);
    return formData;
  }

  private getRequestError(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const validationErrors = error.error?.errors as Record<string, string[]> | undefined;
      if (validationErrors) {
        return Object.values(validationErrors).flat().join(' ');
      }
      if (typeof error.error === 'string') {
        return error.error;
      }
      return error.error?.title ?? error.message;
    }
    return 'Error inesperado al guardar el producto.';
  }

  private resetImportState(): void {
    this.importedRows.set(new Set<number>());
    this.validationErrors.set([]);
    this.importErrors.set([]);
    this.importMessage.set(null);
    this.importProgress.set(0);
  }
}
