import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { memo, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest, toQuery } from "../api";
import type { PagedResult, RelatedIssue } from "../lib/types";
import { StatusChip } from "./badges";
import Modal from "./modal";

const PAGE_SIZE = 5;
const CANDIDATE_PAGE_SIZE = 8;

interface RelatedIssuesProps {
  issueId: number;
  canWrite: boolean;
}

/** AP-227：详情页「相关工单」区块，位于附件下方、评论上方；支持分页、添加（可搜索）与删除。 */
export function RelatedIssues({ issueId, canWrite }: RelatedIssuesProps) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  // AP-366：候选列表只在按 Enter 或点击「搜索」时刷新，避免逐字输入触发请求。
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [linkType, setLinkType] = useState<"Related" | "Dependency">("Related");
  const [candidatePage, setCandidatePage] = useState(1);
  const [error, setError] = useState("");

  const relatedKey = ["issue", issueId, "related"] as const;
  const relatedQuery = useQuery({
    queryKey: [...relatedKey, page, PAGE_SIZE],
    queryFn: () =>
      apiRequest<PagedResult<RelatedIssue>>(`/issues/${issueId}/related?page=${page}&pageSize=${PAGE_SIZE}`),
  });
  const result = relatedQuery.data;

  useEffect(() => {
    if (result && result.total > 0 && page > result.totalPages) setPage(result.totalPages);
  }, [result, page]);

  useEffect(() => {
    setPage(1);
    setError("");
  }, [issueId]);

  useEffect(() => {
    setCandidatePage(1);
  }, [submittedSearch, dialogOpen]);

  const candidatesQuery = useQuery({
    queryKey: ["issue", issueId, "related", "candidates", submittedSearch, candidatePage, CANDIDATE_PAGE_SIZE],
    queryFn: () =>
      apiRequest<PagedResult<RelatedIssue>>(
        `/issues/${issueId}/related/candidates${toQuery({
          search: submittedSearch || undefined,
          page: candidatePage,
          pageSize: CANDIDATE_PAGE_SIZE,
        })}`,
      ),
    enabled: dialogOpen,
    // AP-386：换页期间保留上一页数据，避免列表闪成「正在搜索…」导致弹窗高度抖动。
    placeholderData: keepPreviousData,
    // AP-386：同一搜索结果在翻页 / 重开弹窗时复用缓存，减少请求。
    staleTime: 30_000,
  });
  const candidates = candidatesQuery.data;
  const candidatesBusy = candidatesQuery.isFetching;

  const refreshRelated = () => {
    queryClient.invalidateQueries({ queryKey: relatedKey });
  };

  const addRelated = useMutation({
    mutationFn: (relatedIssueId: number) =>
      apiRequest<RelatedIssue>(`/issues/${issueId}/related`, {
        method: "POST",
        body: JSON.stringify({ relatedIssueId, linkType }),
      }),
    onSuccess: () => {
      setError("");
      refreshRelated();
      queryClient.invalidateQueries({ queryKey: ["issue", issueId, "related", "candidates"] });
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  const removeRelated = useMutation({
    mutationFn: (relatedIssueId: number) =>
      apiRequest(`/issues/${issueId}/related/${relatedIssueId}`, { method: "DELETE" }),
    onSuccess: () => {
      setError("");
      refreshRelated();
      queryClient.invalidateQueries({ queryKey: ["issue", issueId, "related", "candidates"] });
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  // AP-386：回调稳定引用，确保候选列表 memo 在逐字输入时不被重新渲染。
  const handleAddCandidate = useCallback(
    (relatedIssueId: number) => addRelated.mutate(relatedIssueId),
    [addRelated.mutate],
  );
  const handleSearchSubmit = useCallback((value: string) => {
    setSubmittedSearch(value.trim());
    setCandidatePage(1);
  }, []);

  const total = result?.total ?? 0;
  const totalPages = result?.totalPages ?? 1;
  const currentPage = result?.page ?? 1;

  return (
    <section className="issue-related-section" aria-label="相关工单">
      <div className="section-heading">
        <h3>相关工单 · {total}</h3>
        {canWrite ? (
          <button
            type="button"
            className="button ghost small related-add-icon-button"
            aria-label="添加相关工单"
            title="添加相关工单"
            onClick={() => {
              setError("");
              setSubmittedSearch("");
              setCandidatePage(1);
              setDialogOpen(true);
            }}
          >
            ＋
          </button>
        ) : null}
      </div>

      {error && !dialogOpen ? <p className="form-error">{error}</p> : null}

      {relatedQuery.isLoading ? (
        <p className="muted">正在加载相关工单…</p>
      ) : relatedQuery.isError ? (
        <p className="form-error">{(relatedQuery.error as Error).message}</p>
      ) : total === 0 ? (
        <p className="muted related-empty">暂无相关工单</p>
      ) : (
        <ul className="related-list">
          {result?.items.map((item) => (
            <li key={item.id} className={`related-item${item.columnCategory === "Closed" ? " is-closed" : ""}`}>
              <Link
                to={`/issues/${encodeURIComponent(item.key)}`}
                className="related-link"
                title={`${item.key} ${item.title}`}
              >
                <StatusChip name={item.columnName} category={item.columnCategory} />
                <span className="related-key">{item.key}</span>
                <span className="related-title">{item.title}</span>
              </Link>
              {item.isReference ? (
                <span className="related-ref-badge" title="发布关联工单（在描述或评论中引用了当前工单）">
                  发布
                </span>
              ) : null}
              {item.linkType === "Dependency" ? (
                <span
                  className={`related-ref-badge dependency${item.linkDirection === "Incoming" ? " incoming" : ""}`}
                  title={
                    item.linkDirection === "Incoming"
                      ? "该工单依赖本工单"
                      : item.linkDirection === "Outgoing"
                        ? "本工单依赖该工单"
                        : "依赖工单"
                  }
                >
                  {item.linkDirection === "Incoming" ? "←" : item.linkDirection === "Outgoing" ? "→" : "⇅"}
                </span>
              ) : null}
              {!item.isReference && canWrite ? (
                <button
                  type="button"
                  className="link-button danger"
                  aria-label={`删除相关工单 ${item.key}`}
                  disabled={removeRelated.isPending && removeRelated.variables === item.id}
                  onClick={() => removeRelated.mutate(item.id)}
                >
                  删除
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {total > 0 && totalPages > 1 ? (
        <div className="related-pagination">
          <span className="muted">
            第 {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, total)} 条 / 共 {total} 条
          </span>
          <div className="pagination-actions">
            <button
              type="button"
              className="button ghost small"
              disabled={currentPage <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              上一页
            </button>
            <span className="muted">
              第 {currentPage} / {totalPages} 页
            </span>
            <button
              type="button"
              className="button ghost small"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
            >
              下一页
            </button>
          </div>
        </div>
      ) : null}

      {dialogOpen ? (
        <Modal
          title="添加相关工单"
          subtitle="搜索 issue key 或标题，点击添加建立关联（相关双向；依赖为单向：本工单依赖所选工单）"
          onClose={() => setDialogOpen(false)}
          footer={
            <button type="button" className="button ghost" onClick={() => setDialogOpen(false)}>
              关闭
            </button>
          }
        >
          <div className="related-dialog">
            <div className="related-controls-row">
              <label className="related-link-type" htmlFor="related-link-type-select">
                关联类型
                <select
                  id="related-link-type-select"
                  aria-label="关联类型"
                  value={linkType}
                  onChange={(event) => setLinkType(event.target.value as "Related" | "Dependency")}
                >
                  <option value="Related">相关</option>
                  <option value="Dependency">依赖</option>
                </select>
              </label>
              <RelatedSearchBox onSearch={handleSearchSubmit} />
            </div>
            {linkType === "Dependency" ? (
              <p className="related-link-type-hint muted">
                依赖为单向关系：本工单依赖所选工单；对方工单会显示「依赖本工单」。
              </p>
            ) : null}
            {error ? <p className="form-error">{error}</p> : null}
            <div className="related-candidates-panel" aria-busy={candidatesBusy ? "true" : undefined}>
              {candidatesQuery.isLoading ? (
                <p className="muted related-status">正在搜索…</p>
              ) : candidatesQuery.isError ? (
                <p className="form-error">{(candidatesQuery.error as Error).message}</p>
              ) : !candidates || candidates.items.length === 0 ? (
                <p className="muted related-empty">没有可添加的工单</p>
              ) : (
                <RelatedCandidateList
                  items={candidates.items}
                  addingId={addRelated.isPending ? addRelated.variables : undefined}
                  onAdd={handleAddCandidate}
                />
              )}
            </div>
            {candidates && candidates.totalPages > 1 ? (
              <div className="related-pagination">
                <span className="muted">
                  共 {candidates.total} 条 · 第 {candidates.page} / {candidates.totalPages} 页
                </span>
                <div className="pagination-actions">
                  <button
                    type="button"
                    className="button ghost small"
                    disabled={candidates.page <= 1 || candidatesBusy}
                    onClick={() => setCandidatePage((value) => Math.max(1, value - 1))}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    className="button ghost small"
                    disabled={candidates.page >= candidates.totalPages || candidatesBusy}
                    onClick={() => setCandidatePage((value) => value + 1)}
                  >
                    下一页
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

/** AP-386：搜索框独立成 memo 组件且维护草稿态，逐字输入只重渲染本组件，候选列表不随之重渲染。 */
const RelatedSearchBox = memo(function RelatedSearchBox({ onSearch }: { onSearch: (value: string) => void }) {
  const [draft, setDraft] = useState("");
  const submit = useCallback(() => onSearch(draft), [draft, onSearch]);
  return (
    <div className="related-search-row">
      <input
        type="search"
        className="related-search"
        aria-label="搜索工单"
        placeholder="搜索工单 key 或标题，如 AP-227 或 附件"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            submit();
          }
        }}
      />
      <button type="button" className="button primary small" aria-label="搜索相关工单" onClick={submit}>
        搜索
      </button>
    </div>
  );
});

/** AP-366：候选列表独立 memo，搜索框逐字输入时不重渲染列表项，消除输入卡顿。 */
const RelatedCandidateList = memo(function RelatedCandidateList({
  items,
  addingId,
  onAdd,
}: {
  items: PagedResult<RelatedIssue>["items"];
  addingId?: number;
  onAdd: (relatedIssueId: number) => void;
}) {
  return (
    <ul className="related-list related-candidates">
      {items.map((item) => (
        <li key={item.id} className={`related-item${item.columnCategory === "Closed" ? " is-closed" : ""}`}>
          <span className="related-link">
            <StatusChip name={item.columnName} category={item.columnCategory} />
            <span className="related-key">{item.key}</span>
            <span className="related-title">{item.title}</span>
          </span>
          <button
            type="button"
            className="button primary small related-add-button"
            aria-label={`添加 ${item.key}`}
            disabled={addingId === item.id}
            onClick={() => onAdd(item.id)}
          >
            {addingId === item.id ? "添加中…" : "添加"}
          </button>
        </li>
      ))}
    </ul>
  );
});
