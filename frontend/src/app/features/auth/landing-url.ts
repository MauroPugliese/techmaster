import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { SectionAccessService } from '../../core/services/section-access.service';

/** Where to go after signing in: the page asked for, if internal, or the first one the user can see. */
export function resolveLandingUrl(sectionAccess: SectionAccessService, returnUrl: string | null): Observable<string> {
  const raw = returnUrl || '';
  const safeReturn = raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/auth') ? raw : '';
  return sectionAccess.refresh().pipe(
    map((sections) => safeReturn || sectionAccess.getFirstVisiblePath(sections)),
    catchError(() => of(safeReturn || '/profile'))
  );
}
