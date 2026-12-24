"""AP-185: 任务流改为通过 MCP 工具扫描全部项目的 To Do 工单。"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from mcp_client import McpClient

client = McpClient()
client.initialize()

projects = client.call("list_projects")
todo = []
for project in projects:
    key = project["key"]
    result = client.call("list_issues", {"projectKey": key, "sort": "updated", "pageSize": 200})
    for issue in result["items"]:
        if issue["columnName"] == "To Do":
            todo.append({"key": issue["key"], "project": key, "title": issue["title"], "priority": issue["priority"]})
print(json.dumps({"projects": [p["key"] for p in projects], "todo": todo}, ensure_ascii=False, indent=2))
