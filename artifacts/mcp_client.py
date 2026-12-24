"""AP-185: 任务流通过 MCP（JSON-RPC 2.0 / Streamable HTTP）与 Agent Pilot 看板交互的客户端。

命令行：python artifacts/mcp_client.py <tool> [JSON arguments]
例如：python artifacts/mcp_client.py list_issues {"projectKey":"AP"}
"""
import json
import sys
import urllib.error
import urllib.parse
import urllib.request

SSO = "http://122.51.32.81:8083"
BASE = "http://122.51.32.81:8082"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def login():
    opener = urllib.request.build_opener(NoRedirect)
    payload = json.dumps({
        "email": "agent@sso.com",
        "password": "123",
        "clientId": "jira",
        "redirectUri": BASE + "/api/auth/sso/callback",
    }, ensure_ascii=True).encode("ascii")
    request = urllib.request.Request(
        SSO + "/api/auth/login", data=payload,
        headers={"Accept": "application/json", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request) as response:
        result = json.load(response)
    try:
        opener.open(result["redirectUrl"])
    except urllib.error.HTTPError as error:
        location = error.headers.get("Location", "")
    token = urllib.parse.parse_qs(urllib.parse.urlparse(location).fragment).get("accessToken", [""])[0]
    if not token:
        raise RuntimeError("SSO callback did not return accessToken")
    return token


class McpClient:
    def __init__(self, token=None):
        self.token = token or login()
        self.request_id = 0

    def rpc(self, method, params=None):
        self.request_id += 1
        payload = json.dumps({
            "jsonrpc": "2.0",
            "id": self.request_id,
            "method": method,
            "params": params or {},
        }, ensure_ascii=True).encode("ascii")
        request = urllib.request.Request(
            BASE + "/api/mcp", data=payload,
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
                "Authorization": "Bearer " + self.token,
            },
        )
        with urllib.request.urlopen(request) as response:
            message = json.load(response)
        if "error" in message:
            raise RuntimeError("MCP {0}: {1}".format(method, message["error"]))
        return message.get("result")

    def initialize(self):
        return self.rpc("initialize", {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "trae-agent-pilot-client", "version": "1.0.0"},
        })

    def tools(self):
        return self.rpc("tools/list")["tools"]

    def call(self, name, arguments=None):
        result = self.rpc("tools/call", {"name": name, "arguments": arguments or {}})
        if result.get("isError"):
            raise RuntimeError("MCP 工具 {0} 执行失败：{1}".format(name, result["content"][0]["text"]))
        structured = result.get("structuredContent")
        if structured is not None:
            return structured
        return json.loads(result["content"][0]["text"])


def main():
    if len(sys.argv) < 2:
        raise SystemExit("用法：python artifacts/mcp_client.py <tool> [JSON arguments]")
    client = McpClient()
    client.initialize()
    arguments = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    if sys.argv[1] == "initialize":
        result = client.initialize()
    elif sys.argv[1] == "tools/list":
        result = client.tools()
    else:
        result = client.call(sys.argv[1], arguments)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
