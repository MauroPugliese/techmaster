import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { ActivatedRouteSnapshot, provideRouter, withInMemoryScrolling, withViewTransitions, Routes } from '@angular/router';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { authGuard, signedInGuard } from './core/guards/auth.guard';
import { sectionAccessGuard } from './core/guards/section-access.guard';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { reducedMotionEnabled } from './shared/animations/smart-animations';

const appRoutes: Routes = [
  { path: '', redirectTo: '/dashboard', pathMatch: 'full' },
  {
    path: 'auth',
    children: [
      { path: 'login',    loadComponent: () => import('./features/auth/auth.component').then(m => m.LoginComponent) },
      { path: 'register', loadComponent: () => import('./features/auth/auth.component').then(m => m.RegisterComponent) },
      {
        path: 'change-password',
        loadComponent: () => import('./features/auth/change-password.component').then(m => m.ChangePasswordComponent),
        canActivate: [signedInGuard]
      },
      { path: '',         redirectTo: 'login', pathMatch: 'full' }
    ]
  },
  {
    path: '',
    loadComponent: () => import('./shared/components/shell/shell.component').then(m => m.ShellComponent),
    canActivate: [authGuard],
    children: [
      {
        path: 'admin',
        loadComponent: () => import('./features/admin/admin.component').then(m => m.AdminComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'admin' }
      },
      {
        path: 'dashboard',
        loadComponent: () => import('./features/dashboard/dashboard.component').then(m => m.DashboardComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'dashboard' }
      },
      {
        path: 'simulators',
        loadComponent: () => import('./features/simulators/simulators.component').then(m => m.SimulatorsComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'simulators', pageMode: 'environment' }
      },
      {
        path: 'operations',
        loadComponent: () => import('./features/operations/operations.component').then(m => m.OperationsComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'operations' }
      },
      {
        path: 'test-devices',
        loadComponent: () => import('./features/simulators/simulators.component').then(m => m.SimulatorsComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'simulators', pageMode: 'devices' }
      },
      {
        path: 'maintenance',
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'maintenance' },
        children: [
          { path: '',        loadComponent: () => import('./features/maintenance/maintenance.component').then(m => m.MaintenanceComponent) },
          { path: 'planned', loadComponent: () => import('./features/maintenance/planned/planned-maintenance-dashboard.component').then(m => m.PlannedMaintenanceDashboardComponent) }
        ]
      },
      {
        path: 'warehouse',
        loadComponent: () => import('./features/warehouse/warehouse.component').then(m => m.WarehouseComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'warehouse' }
      },
      {
        path: 'shifts',
        loadComponent: () => import('./features/shifts/shifts.component').then(m => m.ShiftsComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'shifts' }
      },
      {
        path: 'analytics/operations',
        loadComponent: () => import('./features/operations-analytics/operations-analytics.component').then(m => m.OperationsAnalyticsComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'operations_analytics' }
      },
      {
        path: 'analytics',
        loadComponent: () => import('./features/analytics/analytics.component').then(m => m.AnalyticsComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'analytics' }
      },
      {
        path: 'tasks',
        loadComponent: () => import('./features/tasks/tasks.component').then(m => m.TasksComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'tasks' }
      },
      {
        path: 'wiki',
        loadComponent: () => import('./features/wiki/wiki.component').then(m => m.WikiComponent),
        canActivate: [sectionAccessGuard],
        data: { sectionKey: 'wiki' }
      },
      {
        path: 'profile',
        loadComponent: () => import('./features/profile/profile.component').then(m => m.ProfileComponent)
      },
      {
        path: 'settings/profile',
        redirectTo: '/profile',
        pathMatch: 'full'
      },
    ]
  },
  { path: '**', redirectTo: '/dashboard' }
];

const NAV_VT_ORDER = [
  'dashboard',
  'simulators',
  'operations',
  'shifts',
  'test-devices',
  'maintenance',
  'warehouse',
  'tasks',
  'analytics',
  'wiki',
  'admin',
  'profile'
];

function extractSnapshotSegment(snap: ActivatedRouteSnapshot | null | undefined): string {
  let node: ActivatedRouteSnapshot | null | undefined = snap;
  while (node) {
    if (node.url && node.url.length > 0 && node.url[0].path) {
      return node.url[0].path;
    }
    node = node.firstChild;
  }
  return 'dashboard';
}

function extractSnapshotPath(snap: ActivatedRouteSnapshot | null | undefined): string {
  const segments: string[] = [];
  let node: ActivatedRouteSnapshot | null | undefined = snap;
  while (node) {
    for (const seg of node.url || []) {
      if (seg.path) segments.push(seg.path);
    }
    node = node.firstChild;
  }
  return segments.join('/');
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection(),
    provideRouter(
      appRoutes,
      withInMemoryScrolling({ scrollPositionRestoration: 'top', anchorScrolling: 'enabled' }),
      withViewTransitions({
        skipInitialTransition: true,
        onViewTransitionCreated: ({ transition, from, to }) => {
          if (extractSnapshotPath(from) === extractSnapshotPath(to)) {
            transition.skipTransition();
            return;
          }

          const pageContent = document.querySelector<HTMLElement>('.page-content');
          if (pageContent && pageContent.scrollTop > 0) {
            pageContent.scrollTop = 0;
          }

          if (reducedMotionEnabled()) {
            transition.skipTransition();
            return;
          }
          const fromIdx = NAV_VT_ORDER.indexOf(extractSnapshotSegment(from));
          const toIdx = NAV_VT_ORDER.indexOf(extractSnapshotSegment(to));
          const dir = (fromIdx !== -1 && toIdx !== -1 && toIdx < fromIdx) ? 'back' : 'forward';
          const root = document.documentElement;
          root.dataset['vtDir'] = dir;

          transition.finished.finally(() => {
            if (root.dataset['vtDir'] === dir) {
              delete root.dataset['vtDir'];
            }
          }).catch(() => {});
        }
      })
    ),
    provideHttpClient(withXhr(), withInterceptors([authInterceptor])),
    provideAnimationsAsync(),
  ]
};