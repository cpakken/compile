import { KeyRoundIcon } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export function AuthorizationRequired() {
  return (
    <main className="grid min-h-svh place-items-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex size-9 items-center justify-center rounded-md bg-muted">
            <KeyRoundIcon />
          </div>
          <CardTitle>Administrator authorization required</CardTitle>
          <CardDescription>
            Open the Control URL printed in the executable terminal. It contains the local
            administrator token for this installation.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          This panel only accepts requests from the local machine and does not expose its API to the
          network application port.
        </CardContent>
      </Card>
    </main>
  )
}
