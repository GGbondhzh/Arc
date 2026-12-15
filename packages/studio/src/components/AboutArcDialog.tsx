import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { ArcLogo } from "./InkosLogo";
import { tr } from "../lib/app-language";
import { ShieldCheck, FileText, Scale, ExternalLink } from "lucide-react";

export function AboutArcDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px] rounded-[24px] p-6 gap-5 bg-card border border-border shadow-xl">
        <DialogHeader className="space-y-3 text-left">
          <div className="flex items-center gap-3">
            <ArcLogo className="w-10 h-10 shrink-0 text-foreground" />
            <div>
              <DialogTitle className="font-serif text-2xl font-medium tracking-tight text-foreground">
                Arc Studio
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                {tr("面向长篇叙事的作者决策工作台", "Author-first narrative workbench")}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-[16px] border border-border bg-secondary/40 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-foreground">
              <ShieldCheck size={14} className="text-primary" />
              <span>{tr("核心铁律", "Core Principles")}</span>
            </div>
            <ul className="space-y-1.5 text-sm text-muted-foreground leading-relaxed">
              <li>• <strong className="text-foreground font-medium">{tr("真相文件拥有事实", "Truth files own facts")}</strong> — {tr("角色、设定、伏笔与时间线以可审计文档为准。", "Characters, canon, hooks, and timeline live in inspectable truth files.")}</li>
              <li>• <strong className="text-foreground font-medium">{tr("Agent 拥有推理", "Agents own reasoning")}</strong> — {tr("起草、连续性审计与修订建议由 Agent 驱动。", "Drafting, continuity audits, and revision proposals are agent-assisted.")}</li>
              <li>• <strong className="text-foreground font-medium">{tr("作者拥有最终决策", "Authors own final decisions")}</strong> — {tr("所有变更提案需经作者确认、拒绝或撤销后才落盘。", "Every proposal requires explicit author approval, rejection, or undo.")}</li>
            </ul>
          </div>

          <div className="rounded-[16px] border border-border bg-card p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-foreground">
              <Scale size={14} className="text-muted-foreground" />
              <span>{tr("上游署名与开源许可", "Upstream Attribution & License")}</span>
            </div>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {tr(
                "Arc 基于开源项目 InkOS（Narcooo/inkos）二次开发，完整保留上游署名与 GNU Affero General Public License v3.0 (AGPL-3.0-only) 许可证。",
                "Arc is derived from the open-source project InkOS (Narcooo/inkos), preserving upstream attribution and the GNU Affero General Public License v3.0 (AGPL-3.0-only).",
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground">
                <FileText size={11} />
                AGPL-3.0-only
              </span>
              <a
                href="https://github.com/Narcooo/inkos"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/50 px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary transition-colors"
              >
                <span>Upstream: InkOS</span>
                <ExternalLink size={11} />
              </a>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
