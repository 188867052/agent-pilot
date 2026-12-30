using System.Net;
using System.Text;
using System.Text.RegularExpressions;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-305：服务端富文本白名单清洗（写入侧），规则与前端 <c>lib/rich-text.ts</c> 的渲染白名单保持一致：
/// 允许 P / BR / STRONG / B / EM / I / U / S / H1 / H2 / H3 / UL / OL / LI / BLOCKQUOTE / PRE / CODE / A / IMG / HR / TABLE / THEAD / TBODY / TR / TH / TD（AP-321）；
/// 其余标签（含 script / style / iframe / svg 等）一律剥离或整块删除；A 只保留安全 href，IMG 只保留站内附件下载地址与 alt。
/// 纯文本（不含成对/结构标签）原样保留，不转义、不改写，保证既有纯文本评论与 Agent 三行格式不受影响。
/// </summary>
public static class RichTextSanitizer
{
    public const int MaxDescriptionLength = 8000;
    public const int MaxCommentLength = 4000;

    private static readonly HashSet<string> AllowedTags = new(StringComparer.OrdinalIgnoreCase)
    {
        "p", "br", "strong", "b", "em", "i", "u", "s", "h1", "h2", "h3",
        "ul", "ol", "li", "blockquote", "pre", "code", "a", "img", "hr",
        "table", "thead", "tbody", "tr", "th", "td"
    };

    private static readonly HashSet<string> VoidTags = new(StringComparer.OrdinalIgnoreCase) { "br", "hr", "img" };

    /// <summary>AP-321：Markdown 表格分隔行（如 |---|---:|）。</summary>
    private static readonly Regex MarkdownTableDivider = new(
        @"^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$",
        RegexOptions.Compiled);

    /// <summary>整块删除（连同内部文本）的危险标签。</summary>
    private static readonly Regex DangerousBlock = new(
        @"<\s*(script|style|iframe|object|embed|template|noscript|svg|math)\b[^>]*>.*?<\s*/\s*\1\s*>",
        RegexOptions.IgnoreCase | RegexOptions.Singleline | RegexOptions.Compiled);

    private static readonly Regex CommentPattern = new(
        @"<!--[\s\S]*?-->", RegexOptions.Compiled);

    /// <summary>单向危险标签（没有闭合标签时也整块删到标签结束）。</summary>
    private static readonly Regex DangerousSingle = new(
        @"<\s*/?\s*(script|style|iframe|object|embed|template|noscript|svg|math)\b[^>]*>",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex TagPattern = new(
        @"<\s*(/?)\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>",
        RegexOptions.Compiled);

    private static readonly Regex AttributePattern = new(
        @"([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:""([^""]*)""|'([^']*)'|([^\s""`=<>]+)))?",
        RegexOptions.Compiled);

    private static readonly Regex AttachmentSrc = new(
        @"^/api/attachments/(\d+)/download(?:\?[^""'\s<>]*)?$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>与前端 lib/rich-text.ts 的 looksLikeHtmlMarkup 一致：结构化标签出现，或非结构标签成对出现，才按富文本清洗。</summary>
    private static readonly HashSet<string> StructuralTags = new(StringComparer.OrdinalIgnoreCase)
    {
        "p", "br", "ul", "ol", "li", "blockquote", "pre", "code", "h1", "h2", "h3", "img", "hr",
        "table", "thead", "tbody", "tr", "th", "td"
    };

    private static bool LooksLikeMarkup(string raw)
    {
        foreach (Match match in TagPattern.Matches(raw))
        {
            var tag = match.Groups[2].Value.ToLowerInvariant();
            if (StructuralTags.Contains(tag)) return true;
            var isClosing = match.Groups[1].Value == "/";
            var pair = isClosing
                ? new Regex($@"<\s*{tag}\b(?:[^>]*)>", RegexOptions.IgnoreCase).IsMatch(raw)
                : new Regex($@"<\s*/\s*{tag}\s*>", RegexOptions.IgnoreCase).IsMatch(raw);
            if (pair) return true;
        }
        return false;
    }

    /// <summary>清洗富文本：返回白名单 HTML；纯文本原样返回（仅去除首尾空白由调用方处理）。</summary>
    public static string? Sanitize(string? value)
    {
        if (string.IsNullOrEmpty(value)) return TextValue.OrNull(value);

        var trimmed = value.Trim();
        if (!LooksLikeMarkup(trimmed)) return trimmed;

        var working = value;
        // 反复删除危险块，防止嵌套或拼接绕过。
        string previous;
        do
        {
            previous = working;
            working = CommentPattern.Replace(working, string.Empty);
            working = DangerousBlock.Replace(working, string.Empty);
        } while (working != previous);
        working = DangerousSingle.Replace(working, string.Empty);

        var builder = new StringBuilder(working.Length);
        var last = 0;
        foreach (Match match in TagPattern.Matches(working))
        {
            AppendText(builder, working.AsSpan(last, match.Index - last));
            last = match.Index + match.Length;

            var isClosing = match.Groups[1].Value == "/";
            var tag = match.Groups[2].Value.ToLowerInvariant();
            if (!AllowedTags.Contains(tag)) continue; // 非白名单标签：仅剥离标签本身，保留内部文本

            if (isClosing)
            {
                if (!VoidTags.Contains(tag)) builder.Append("</").Append(tag).Append('>');
                continue;
            }

            if (tag == "a")
            {
                var href = SanitizeHref(GetAttribute(match.Groups[3].Value, "href"));
                builder.Append("<a");
                if (href is not null) builder.Append(" href=\"").Append(WebUtility.HtmlEncode(href)).Append('"');
                builder.Append('>');
            }
            else if (tag == "img")
            {
                var src = SanitizeAttachmentSrc(GetAttribute(match.Groups[3].Value, "src"));
                if (src is null) continue; // 非附件图片地址直接丢弃
                var alt = GetAttribute(match.Groups[3].Value, "alt");
                builder.Append("<img src=\"").Append(src).Append('"');
                if (!string.IsNullOrWhiteSpace(alt))
                    builder.Append(" alt=\"").Append(WebUtility.HtmlEncode(Truncate(alt!.Trim(), 200))).Append('"');
                builder.Append('>');
            }
            else if (tag == "br")
            {
                builder.Append("<br>");
            }
            else if (tag == "hr")
            {
                builder.Append("<hr>");
            }
            else
            {
                builder.Append('<').Append(tag).Append('>');
            }
        }
        AppendText(builder, working.AsSpan(last));
        return builder.ToString().Trim();
    }

    private static void AppendText(StringBuilder builder, ReadOnlySpan<char> text)
    {
        if (text.IsEmpty) return;
        // 标签之外的裸 < / > 统一转义，避免残留片段在再次渲染时被拼成标签。
        foreach (var ch in text.ToString())
        {
            switch (ch)
            {
                case '<': builder.Append("&lt;"); break;
                case '>': builder.Append("&gt;"); break;
                default: builder.Append(ch); break;
            }
        }
    }

    private static string? GetAttribute(string attributes, string name)
    {
        foreach (Match match in AttributePattern.Matches(attributes))
        {
            if (!string.Equals(match.Groups[1].Value, name, StringComparison.OrdinalIgnoreCase)) continue;
            var value = match.Groups[2].Success ? match.Groups[2].Value
                : match.Groups[3].Success ? match.Groups[3].Value
                : match.Groups[4].Success ? match.Groups[4].Value : null;
            if (value is not null) return WebUtility.HtmlDecode(value);
        }
        return null;
    }

    private static string? SanitizeHref(string? href)
    {
        if (string.IsNullOrWhiteSpace(href)) return null;
        var trimmed = href.Trim();
        if (trimmed.StartsWith('/') && !trimmed.StartsWith("//", StringComparison.Ordinal)) return trimmed;
        if (trimmed.StartsWith('#')) return trimmed;
        if (Uri.TryCreate(trimmed, UriKind.Absolute, out var uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeMailto))
            return trimmed;
        return null;
    }

    private static string? SanitizeAttachmentSrc(string? src)
    {
        if (string.IsNullOrWhiteSpace(src)) return null;
        var trimmed = src.Trim();
        var match = AttachmentSrc.Match(trimmed);
        // 存储态不带登录令牌：只保留附件下载地址，去掉查询串里的 token。
        return match.Success ? $"/api/attachments/{match.Groups[1].Value}/download" : null;
    }

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];

    /// <summary>清洗并校验描述长度（超长抛出 400）。</summary>
    public static string? SanitizeDescription(string? value)
    {
        var sanitized = Sanitize(value);
        if (sanitized is not null && sanitized.Length > MaxDescriptionLength)
            throw new DomainException($"问题描述不能超过 {MaxDescriptionLength} 个字符。", 400);
        return sanitized;
    }

    /// <summary>清洗并校验评论长度（超长抛出 400）；AP-321：先把 Markdown 表格转成白名单 HTML 表格。</summary>
    public static string SanitizeComment(string? value)
    {
        var sanitized = Sanitize(RenderMarkdownTables(value)) ?? string.Empty;
        if (sanitized.Length > MaxCommentLength)
            throw new DomainException($"评论内容不能超过 {MaxCommentLength} 个字符。", 400);
        return sanitized;
    }

    /// <summary>AP-321：把纯文本中的 Markdown 管道表格转成 HTML 表格，其余内容保持不变。单元格先 HTML 转义，再转换 **加粗** / `行内代码`。</summary>
    public static string RenderMarkdownTables(string? value)
    {
        if (string.IsNullOrEmpty(value) || !value.Contains('|')) return value ?? string.Empty;
        var lines = value.Replace("\r\n", "\n").Split('\n');
        var result = new StringBuilder(value.Length);
        var i = 0;
        while (i < lines.Length)
        {
            if (i + 1 < lines.Length && IsTableRow(lines[i]) && MarkdownTableDivider.IsMatch(lines[i + 1]))
            {
                var headers = ParseCells(lines[i]);
                result.Append("<table><thead><tr>");
                foreach (var cell in headers) result.Append("<th>").Append(FormatCell(cell)).Append("</th>");
                result.Append("</tr></thead><tbody>");
                i += 2;
                while (i < lines.Length && IsTableRow(lines[i]))
                {
                    var cells = ParseCells(lines[i]);
                    result.Append("<tr>");
                    for (var c = 0; c < headers.Count; c++)
                        result.Append("<td>").Append(FormatCell(c < cells.Count ? cells[c] : string.Empty)).Append("</td>");
                    result.Append("</tr>");
                    i++;
                }
                result.Append("</tbody></table>");
                continue;
            }
            if (result.Length > 0 && result[result.Length - 1] != '\n') result.Append('\n');
            result.Append(lines[i]);
            i++;
        }
        return result.ToString();
    }

    private static bool IsTableRow(string line) => line.Contains('|') && line.Trim().Trim('|').Contains('|');

    private static List<string> ParseCells(string line)
    {
        var trimmed = line.Trim().Trim('|');
        return trimmed.Split('|').Select(cell => cell.Trim()).ToList();
    }

    private static string FormatCell(string cell)
    {
        var encoded = WebUtility.HtmlEncode(cell);
        encoded = Regex.Replace(encoded, @"\*\*(.+?)\*\*", "<strong>$1</strong>");
        return Regex.Replace(encoded, @"`([^`]+)`", "<code>$1</code>");
    }
}
