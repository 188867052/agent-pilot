import { useParams } from "react-router-dom";
import { ProjectSettingsPanel } from "../components/project-settings-panel";

/**
 * 项目设置独立页面（/:projectKey/settings，兼容旧链接）。
 * AP-264：具体项目设置已内嵌到全局设置「项目设置」页签下，这里只保留兼容入口，内容复用同一个面板组件。
 */
export default function SettingsPage() {
  const { projectKey = "" } = useParams();

  return (
    <div className="settings-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">设置</p>
          <h1>项目设置</h1>
          <p className="muted">项目信息与工作流列。列即状态，调整顺序后看板会同步变化。</p>
        </div>
      </section>
      <ProjectSettingsPanel projectKey={projectKey} />
    </div>
  );
}
