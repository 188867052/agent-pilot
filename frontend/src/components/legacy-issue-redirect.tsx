import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiRequest } from "../api";
import type { ProjectSummary } from "../lib/types";
import { issueDetailPath } from "../hooks/use-open-issue";

/** AP-84: 旧 JIRA-<n> 链接的目标项目 Key 从数据库项目列表动态解析，不在代码中写死。 */
export default function LegacyIssueRedirect({ legacyNumber }: { legacyNumber: string }) {
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      const projects = await apiRequest<ProjectSummary[]>("/projects");
      for (const project of projects) {
        try {
          await apiRequest(`/issues/key/${project.key}-${legacyNumber}`);
          if (active) setTarget(issueDetailPath(`${project.key}-${legacyNumber}`));
          return;
        } catch {
          // 该项目中不存在对应编号，继续查找下一个项目。
        }
      }
      if (projects.length > 0 && active) setTarget(issueDetailPath(`${projects[0].key}-${legacyNumber}`));
      else if (active) setTarget("/");
    })().catch(() => {
      if (active) setTarget("/");
    });
    return () => {
      active = false;
    };
  }, [legacyNumber]);

  if (!target) return <div className="page-shell route-loading">正在解析问题链接…</div>;
  return <Navigate to={target} replace />;
}
