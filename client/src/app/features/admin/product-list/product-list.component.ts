import { Component, ViewChild, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Product } from '../../../core/models/product.model';
import { CsvPreviewService } from '../../../core/services/csv-preview.service';
import { ProductGridComponent } from '../../../shared/product-grid/product-grid.component';
import { BidsDialogComponent } from '../bids-dialog/bids-dialog.component';

@Component({
  selector: 'app-product-list',
  imports: [ProductGridComponent, RouterLink, BidsDialogComponent],
  templateUrl: './product-list.component.html',
  styleUrl: './product-list.component.css',
})
export class ProductListComponent {
  @ViewChild(ProductGridComponent) private grid?: ProductGridComponent;

  private readonly router = inject(Router);
  private readonly csvPreviewService = inject(CsvPreviewService);

  readonly bidsTarget = signal<Product | null>(null);
  readonly csvError = signal<string | null>(null);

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
      await this.router.navigateByUrl('/admin/csv-preview');
    } catch (error) {
      this.csvError.set(
        error instanceof Error ? error.message : 'No se pudo leer el archivo CSV. Inténtalo de nuevo.',
      );
    }
  }

  downloadCsvTemplate(): void {
    const rows = [
      [
        'name',
        'image',
        'startingPrice',
        'publisher',
        'collection',
        'equipo',
        'tipoCromo',
        'isNumbered',
        'numbering',
        'auctionEndTime',
      ],
      [
        'Cromo de ejemplo',
        'imagen.jpg',
        '1.00',
        'Editorial de ejemplo',
        'Colección de ejemplo',
        'Equipo de ejemplo',
        'Cromo individual',
        'false',
        '',
        '2027-01-31T20:00',
      ],
    ];
    const contents =
      '\uFEFF' +
      rows
        .map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(';'))
        .join('\r\n');
    const url = URL.createObjectURL(new Blob([contents], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'plantilla-productos.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  onViewBids(product: Product): void {
    this.bidsTarget.set(product);
  }

  onBidsClosed(): void {
    this.bidsTarget.set(null);
  }

  onBidsChanged(): void {
    this.grid?.load();
  }

}
