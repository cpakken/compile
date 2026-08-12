import { Link, Outlet, useRouterState } from '@tanstack/react-router'
import {
  ActivityIcon,
  DatabaseBackupIcon,
  LayoutDashboardIcon,
  ServerCogIcon,
  ShieldCheckIcon,
} from 'lucide-react'
import { useLiveConnectionStatus } from '@/components/live-connection'
import { ThemeSelector } from '@/components/theme'
import { Badge } from '@/components/ui/badge'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { TooltipProvider } from '@/components/ui/tooltip'

const navigation = [
  { to: '/', label: 'Overview', icon: LayoutDashboardIcon },
  { to: '/access', label: 'Access', icon: ShieldCheckIcon },
  { to: '/resources', label: 'Resources', icon: ActivityIcon },
  { to: '/backups', label: 'Backups', icon: DatabaseBackupIcon },
] as const

export function ControlLayout() {
  const liveConnection = useLiveConnectionStatus()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const page = navigation.find((item) => item.to === pathname) ?? navigation[0]

  return (
    <TooltipProvider delay={0}>
      <SidebarProvider>
        <Sidebar collapsible="icon">
          <SidebarHeader>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton size="lg" render={<Link to="/" />}>
                  <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
                    <ServerCogIcon />
                  </div>
                  <span className="flex min-w-0 flex-col">
                    <strong>Runtime Control</strong>
                    <span className="text-muted-foreground">Local administration</span>
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>Management</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navigation.map((item) => (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        render={<Link to={item.to} />}
                        isActive={pathname === item.to}
                        tooltip={item.label}
                      >
                        <item.icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
        </Sidebar>
        <SidebarInset className="min-w-0">
          <header className="sticky top-0 z-30 flex h-12 items-center justify-between gap-3 border-b bg-background/90 px-4 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-2">
              <SidebarTrigger />
              <h1 className="truncate text-sm font-semibold">{page.label}</h1>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                variant={
                  liveConnection === 'live'
                    ? 'secondary'
                    : liveConnection === 'offline'
                      ? 'destructive'
                      : 'outline'
                }
              >
                {liveConnection === 'live'
                  ? 'Live'
                  : liveConnection === 'offline'
                    ? 'Offline'
                    : 'Connecting'}
              </Badge>
              <ThemeSelector />
            </div>
          </header>
          <main className="flex w-full flex-1 flex-col p-4 md:p-6">
            <Outlet />
          </main>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
