"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Layers } from "lucide-react";

const MODULE_INFO: Record<string, { title: string; milestone: string }> = {
  "live-queue": { title: "Live Patient Queue Board", milestone: "Milestone 3" },
  appointments: { title: "Appointments & Schedule", milestone: "Milestone 4" },
  "walk-ins": { title: "Walk-ins & Check-in", milestone: "Milestone 4" },
  patients: { title: "Patients Directory", milestone: "Milestone 4" },
  inbox: { title: "WhatsApp Inbox", milestone: "Milestone 4" },
  "follow-ups": { title: "Follow-ups", milestone: "Milestone 4" },
  doctors: { title: "Doctors & Availability", milestone: "Milestone 4" },
  services: { title: "Services & Fees", milestone: "Milestone 4" },
  reports: { title: "Reports & Executive Analytics", milestone: "Milestone 4" },
  "activity-log": { title: "Activity Log", milestone: "Milestone 4" },
  help: { title: "Help & Support", milestone: "Milestone 4" },
  settings: { title: "Settings", milestone: "Milestone 4" },
};

export default function ReceptionModulePlaceholder() {
  const params = useParams<{ module: string }>();
  const slug = String(params?.module || "");
  const info = MODULE_INFO[slug] || {
    title: slug.replace(/-/g, " "),
    milestone: "Upcoming Milestone",
  };

  return (
    <div className="bg-gt-surface rounded-gt-card border border-gt-line p-8 max-w-2xl">
      <div className="w-11 h-11 rounded-gt-input bg-gt-primary-50 text-gt-primary flex items-center justify-center mb-4">
        <Layers className="w-5 h-5" />
      </div>
      <span className="inline-block px-2.5 py-0.5 rounded-full bg-gt-info-bg text-gt-info text-[11px] font-semibold mb-2">
        Scheduled for {info.milestone}
      </span>
      <h1 className="text-[24px] font-bold text-gt-ink capitalize">{info.title}</h1>
      <p className="text-[14px] text-gt-muted mt-2">
        This sidebar module shares the live Clinical Teal shell, real-time SSE stream, and PostgreSQL{" "}
        <code className="font-mono text-gt-ink">BranchContext</code> foundation built in Milestones 1 &amp; 2.
      </p>
      <div className="mt-6">
        <Link
          href="/reception"
          className="inline-flex items-center gap-2 h-10 px-4 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Reception Dashboard
        </Link>
      </div>
    </div>
  );
}
