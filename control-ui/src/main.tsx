import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'

import "./index.css"
import { AuthorizationRequired } from '@/components/authorization-required'
import { ThemeProvider } from '@/components/theme'
import { Toaster } from '@/components/ui/sonner'
import { captureAdminToken, hasAdminToken } from '@/lib/control-api'
import { router } from '@/router'

captureAdminToken()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 2_000,
    },
  },
})

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      {hasAdminToken() ? (
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      ) : (
        <AuthorizationRequired />
      )}
      <Toaster />
    </ThemeProvider>
  </StrictMode>
)
