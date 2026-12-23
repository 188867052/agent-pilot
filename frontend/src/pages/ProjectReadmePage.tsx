import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { apiRequest } from "../api";
import { MarkdownContent } from "../lib/markdown";

interface ProjectReadme {
  repoUrl: string;
  readmeUrl: string;
  markdown: string;
}

/** AP-95 返工：独立的 README 页面（不再使用弹出框），按 Markdown 格式展示项目 GitHub README。 */
export default function ProjectReadmePage() {
  const { projectKey = "" } = useParams();
  const { data, isLoading, error } = useQuery({
    queryKey: ["project", projectKey, "readme"],
    queryFn: () => apiRequest<ProjectReadme>(`/projects/${projectKey}/readme`),
    enabled: Boolean(projectKey)
  });

  return (
    <section className="page-shell readme-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">项目文档</p>
          <h1>{projectKey} · README</h1>
          <p className="muted">项目 GitHub README 文档</p>
        </div>
        {data ? (
          <a className="button ghost" href={data.readmeUrl} target="_blank" rel="noopener noreferrer">
            在 GitHub 打开 README
          </a>
        ) : (
          <Link className="button ghost" to="board">返回看板</Link>
        )}
      </div>

      <div className="panel readme-page-body">
        {isLoading ? <p className="muted">正在读取 README…</p> : null}
        {error ? (
          <div className="empty-state">
            <p className="form-error">{(error as Error).message}</p>
            <p className="muted">请在项目描述的 GitHub 仓库地址中配置 README.md。</p>
          </div>
        ) : null}
        {data ? <MarkdownContent markdown={data.markdown} /> : null}
      </div>
    </section>
  );
}
