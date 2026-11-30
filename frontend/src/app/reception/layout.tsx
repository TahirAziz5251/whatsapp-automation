import { BranchProvider } from "@/context/BranchContext";
import ReceptionShell from "@/components/reception/ReceptionShell";

export default function ReceptionLayout({ children }: { children: React.ReactNode }) {
  return (
    <BranchProvider>
      <ReceptionShell>{children}</ReceptionShell>
    </BranchProvider>
  );
}
