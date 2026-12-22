import { withAttachmentTokens } from "../lib/rich-text";
import Modal from "./modal";

interface Props {
  attachment: { id: number; fileName: string };
  onClose: () => void;
}

/** JIRA-39: 附件图片预览，按容器完整显示；按 Admin 反馈去掉放大/缩小，仅保留下载。 */
export default function ImagePreview({ attachment, onClose }: Props) {
  const src = withAttachmentTokens(`/api/attachments/${attachment.id}/download`);

  const download = () => {
    const anchor = document.createElement("a");
    anchor.href = src;
    anchor.download = attachment.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  return (
    <Modal
      title={attachment.fileName}
      onClose={onClose}
      wide
      footer={
        <>
          <div className="spacer" />
          <button type="button" className="button primary small" onClick={download}>
            下载
          </button>
        </>
      }
    >
      <div className="image-preview-stage">
        <img src={src} alt={attachment.fileName} />
      </div>
    </Modal>
  );
}
