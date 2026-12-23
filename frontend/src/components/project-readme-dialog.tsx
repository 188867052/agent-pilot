import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { MarkdownContent } from "../lib/markdown";
import Modal from "./modal";

interface ProjectReadme {
  repoUrl: string;
  readmeUrl: string;
  markdown: string;
}

/** AP-95: 以 Markdown 格式查看项目 GitHub README 文档。 */
export default function ProjectReadmeDialog({ projectKey, onClose }: { projectKey: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["project", projectKey, "readme"],
    queryFn: () => apiRequest<ProjectReadme>(`/projects/${projectKey}/readme`)
  });

  return (
    <Modal
      title={`${projectKey} · README`}
      subtitle={data ? "项目 GitHub README 文档" : "正在读取项目 README 文档"}
      onClose={onClose}
      wide
      footer={
        data ? (
          <a className="button ghost small" href={data.readmeUrl} target="_blank" rel="noopener noreferrer">
            在 GitHub 打开 README
          </a>
        ) : null
      }
    >
      {isLoading ? <p className="muted">正在读取 README…</p> : null}
      {error ? <p className="form-error">{(error as Error).message}</p> : null}
      {data ? <MarkdownContent markdown={data.markdown} /> : null}
    </Modal>
  );
}
