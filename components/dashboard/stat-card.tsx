import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface StatCardProps {
  label: string;
  value: string | number;
  hint?: string;
  live?: boolean;
}

export function StatCard({ label, value, hint, live }: StatCardProps) {
  return (
    <Card className="rounded-none border-0 [--card-spacing:1.5rem]">
      <CardHeader className="gap-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl leading-none font-medium tabular-nums">
          {value}
        </CardTitle>
      </CardHeader>
      {hint ? (
        <CardContent>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            {live ? <span className="size-2 rounded-full bg-slack-green" aria-hidden /> : null}
            <span>{hint}</span>
          </p>
        </CardContent>
      ) : null}
    </Card>
  );
}
