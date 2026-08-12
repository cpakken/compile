import {
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { ControlLayout } from '@/components/control-layout'
import { AccessPage } from '@/features/access-page'
import { BackupsPage } from '@/features/backups-page'
import { OverviewPage } from '@/features/overview-page'
import { ResourcesPage } from '@/features/resources-page'

const rootRoute = createRootRoute({ component: ControlLayout })

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: OverviewPage,
})

const accessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/access',
  component: AccessPage,
})

const backupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/backups',
  component: BackupsPage,
})

const resourcesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/resources',
  component: ResourcesPage,
})

const routeTree = rootRoute.addChildren([
  overviewRoute,
  accessRoute,
  resourcesRoute,
  backupsRoute,
])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
