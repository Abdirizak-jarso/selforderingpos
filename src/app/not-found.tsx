import { SearchX } from "lucide-react";
import { CalmScreen } from "@/components/ui";

export default function NotFound() {
  return (
    <CalmScreen icon={SearchX} title="Page not found">
      We couldn&apos;t find that page. If you scanned a table QR code, please ask a member of staff for help.
    </CalmScreen>
  );
}
