// =============================================================================
// shared/components/report-dialog/pdf-pages.component.ts — The pages of a PDF, one below the other
// =============================================================================
import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, OnInit, Output, SimpleChanges
} from '@angular/core';
import type { PDFDocumentLoadingTask, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { base64ToBytes } from '../../utils/base64.util';

/** Size on screen at 100%: PDF points are 1/72 of an inch, CSS pixels 1/96. */
const CSS_UNITS = 96 / 72;
/** Room around the pages, both sides. */
const PADDING = 48;
const MIN_SCALE = 0.25;
const MAX_SCALE = 2;
/** Smallest and largest page when it is fitted to the window: whole if it can be read, never above its real size. */
const MIN_FIT = 0.7;
const MAX_FIT = 1;

interface PageBox {
  number: number;
  width: number;
  height: number;
}

@Component({
  selector: 'app-pdf-pages',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (page of pages; track page.number) {
      <div class="pdf-page" role="img"
        [attr.data-page]="page.number"
        [attr.aria-label]="'Page ' + page.number + ' of ' + pages.length"
        [style.width.px]="page.width * scale * units"
        [style.height.px]="page.height * scale * units"></div>
    }
  `,
  styles: [`
    :host {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 20px;
      overflow: auto;
      padding: 24px;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(100, 116, 139, 0.45) transparent;
    }
    .pdf-page {
      flex: none;
      margin: 0 auto;
      background: #FFFFFF;
      box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12), 0 8px 24px -8px rgba(15, 23, 42, 0.22);
    }
    :host ::ng-deep .pdf-page canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
  `]
})
export class PdfPagesComponent implements OnInit, OnChanges, OnDestroy {
  /** The file, in base64. */
  @Input({ required: true }) pdf = '';
  /** 1 is the real size. `null` fits the page to the window. */
  @Input() zoom: number | null = null;
  @Output() readonly scaleChange = new EventEmitter<number>();
  @Output() readonly pageChange = new EventEmitter<number>();
  @Output() readonly loaded = new EventEmitter<void>();
  @Output() readonly failed = new EventEmitter<void>();

  readonly units = CSS_UNITS;
  pages: PageBox[] = [];
  scale = 1;

  private version = 0;
  private document: PDFDocumentLoadingTask | null = null;
  private proxies: PDFPageProxy[] = [];
  /** What is drawn in each page, to draw again only what changed. */
  private readonly drawn = new Map<number, string>();
  private readonly tasks = new Map<number, RenderTask>();
  private readonly near = new Set<number>();
  private intersections: IntersectionObserver | null = null;
  private resizes: ResizeObserver | null = null;
  private currentPage = 1;

  constructor(private host: ElementRef<HTMLElement>, private zone: NgZone, private cdr: ChangeDetectorRef) {}

  ngOnInit(): void {
    this.zone.runOutsideAngular(() => {
      const element = this.host.nativeElement;
      this.intersections = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset['page']);
          if (entry.isIntersecting) this.near.add(page);
          else this.near.delete(page);
        }
        this.drawNear();
      }, { root: element, rootMargin: '800px 0px' });
      this.resizes = new ResizeObserver(() => this.zone.run(() => this.updateScale()));
      this.resizes.observe(element);
      element.addEventListener('scroll', this.onScroll, { passive: true });
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['pdf']) void this.load();
    else if (changes['zoom']) this.updateScale();
  }

  ngOnDestroy(): void {
    this.version += 1;
    this.intersections?.disconnect();
    this.resizes?.disconnect();
    this.host.nativeElement.removeEventListener('scroll', this.onScroll);
    this.tasks.forEach((task) => task.cancel());
    void this.document?.destroy();
  }

  private async load(): Promise<void> {
    const version = ++this.version;
    let task: PDFDocumentLoadingTask | null = null;
    try {
      const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist');
      GlobalWorkerOptions.workerPort ??= new Worker(new URL('./pdf.worker', import.meta.url), { type: 'module' });
      task = getDocument({ data: base64ToBytes(this.pdf) });
      const file = await task.promise;
      const proxies = await Promise.all(Array.from({ length: file.numPages }, (_, i) => file.getPage(i + 1)));
      if (version !== this.version) {
        void task.destroy();
        return;
      }
      // The old pages stay visible until the new ones are drawn over them.
      this.tasks.forEach((running) => running.cancel());
      const previous = this.document;
      this.document = task;
      this.proxies = proxies;
      this.drawn.clear();
      this.pages = proxies.map((proxy, i) => {
        const { width, height } = proxy.getViewport({ scale: 1 });
        return { number: i + 1, width, height };
      });
      this.updateScale();
      this.intersections?.disconnect();
      this.near.clear();
      this.host.nativeElement.querySelectorAll('.pdf-page').forEach((page) => this.intersections?.observe(page));
      void previous?.destroy();
      this.onScroll();
      this.loaded.emit();
    } catch {
      void task?.destroy();
      if (version === this.version) this.failed.emit();
    }
  }

  private updateScale(): void {
    const page = this.pages[0];
    const { clientWidth, clientHeight } = this.host.nativeElement;
    if (!page || !clientWidth) return;
    const byWidth = (clientWidth - PADDING) / (page.width * CSS_UNITS);
    const byHeight = (clientHeight - PADDING) / (page.height * CSS_UNITS);
    const wanted = this.zoom ?? Math.min(MAX_FIT, byWidth, Math.max(MIN_FIT, byHeight));
    this.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, wanted));
    this.scaleChange.emit(this.scale);
    this.cdr.detectChanges();
    this.zone.runOutsideAngular(() => this.drawNear());
  }

  private drawNear(): void {
    for (const number of this.near) void this.draw(number);
  }

  private async draw(number: number): Promise<void> {
    const proxy = this.proxies[number - 1];
    const box = this.host.nativeElement.querySelector<HTMLElement>(`.pdf-page[data-page="${number}"]`);
    if (!proxy || !box) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = proxy.getViewport({ scale: this.scale * CSS_UNITS * ratio });
    const key = `${this.version}:${viewport.width}`;
    if (this.drawn.get(number) === key) return;
    this.drawn.set(number, key);
    this.tasks.get(number)?.cancel();
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const task = proxy.render({ canvas, viewport });
    this.tasks.set(number, task);
    try {
      await task.promise;
      if (this.drawn.get(number) === key) box.replaceChildren(canvas);
    } catch {
      // Cancelled because the zoom or the document changed: the new drawing replaces it.
      if (this.drawn.get(number) === key) this.drawn.delete(number);
    } finally {
      if (this.tasks.get(number) === task) this.tasks.delete(number);
    }
  }

  /** The page at one third of the window is the one being read. */
  private readonly onScroll = (): void => {
    const element = this.host.nativeElement;
    const line = element.scrollTop + element.clientHeight / 3;
    let page = 1;
    element.querySelectorAll<HTMLElement>('.pdf-page').forEach((box, i) => {
      if (box.offsetTop <= line) page = i + 1;
    });
    if (page === this.currentPage) return;
    this.currentPage = page;
    this.zone.run(() => this.pageChange.emit(page));
  };
}
