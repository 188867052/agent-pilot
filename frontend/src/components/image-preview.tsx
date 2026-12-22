import { useState } from "react";
import { withAttachmentTokens } from "../lib/rich-text";
import Modal from "./modal";

interface Props {
  attachment: { id: number; fileName: string };
  onClose: () => void;
}

/** JIRA-39: 附件图片预览，不再直接下载；支持放大、缩小与下载。 */
export default function ImagePreview({ attachment, onClose }: Props) {
  const [scale, setScale] = useState(1);
  const src = withAttachmentTokens(`/api/attachments/${attachment.id}/download`);

  const zoomIn = () => setScale((value) => Math.min(3, Number((value + 0.25).toFixed(2))));
  const zoomOut = () => setScale((value) => Math.max(0.25, Number((value - 0.25).toFixed(2))));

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
      subtitle={`当前缩放 ${Math.round(scale * 100)}%`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button ghost small" onClick={zoomOut} disabled={scale <= 0.25}>
            缩小 −
          </button>
          <button type="button" className="button ghost small" onClick={() => setScale(1)}>
            重置
          </button>
          <button type="button" className="button ghost small" onClick={zoomIn} disabled={scale >= 3}>
            放大 +
          </button>
          <div className="spacer" />
          <button type="button" className="button primary small" onClick={download}>
            下载
          </button>
        </>
      }
    >
      <div className="image-preview-stage">
        <img src={src} alt={attachment.fileName} style={{ transform: `scale(${scale})` }} />
      </div>
    </Modal>
  );
}
