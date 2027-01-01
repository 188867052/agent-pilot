# Playwright.Xml

使用 Python 实现的 XML 驱动浏览器自动化类库：只需编写 XML 配置，即可控制浏览器的输入、跳转、点击等操作，无需编译、无需部署。

## 安装

```bash
pip install -e .[playwright]
playwright install chromium
```

仅解析 / 校验 XML（不启动浏览器）时无需安装 Playwright：

```bash
pip install -e .
```

离线环境（无需 pip）可直接把 `src` 加入模块搜索路径使用：

```bash
PYTHONPATH=src python -m unittest discover -s tests -v
PYTHONPATH=src python -c "from playwright_xml import parse_xml; print(parse_xml('examples/demo.xml').cases)"
```

## 快速开始

编写 `examples/demo.xml`：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<playwright baseUrl="https://${HOST}" timeout="10000" headless="true" viewport="1280x720">
  <parameter name="HOST" value="example.com" />
  <parameter name="USER" value="admin" />
  <parameter name="PASSWORD" value="123" />
  <case name="登录示例">
    <step action="goto" url="/login" />
    <step action="fill" selector="#username" value="${USER}" />
    <step action="fill" selector="#password" value="${PASSWORD}" />
    <step action="click" selector="#submit" />
    <step action="waitForURL" value="/home" />
    <step action="assertText" selector=".welcome" value="欢迎" />
    <step action="screenshot" path="artifacts/login.png" fullPage="true" />
  </case>
</playwright>
```

运行（Python 自动读取 `<parameter>` 节点并给 `${NAME}` 赋值，无需手动传参）：

```python
from playwright_xml import run_xml

run_xml("examples/demo.xml")
```

解析结果中可直接读取参数字典：

```python
from playwright_xml import parse_xml, run_suite

suite = parse_xml("examples/demo.xml")
print(suite.parameters)                     # {'HOST': 'example.com', 'USER': 'admin', 'PASSWORD': '123'}
print(suite.get_parameter("USER"))          # admin
run_suite(suite, base_url="https://staging.example.com")
```

若需在运行时覆盖 XML 中的某个参数，可传 `parameters`：

```python
run_xml("examples/demo.xml", parameters={"USER": "alice", "PASSWORD": "456"})
```

## XML 配置说明

根节点 `<playwright>`（或 `<suite>`）属性：

| 属性       | 说明                    | 默认值     |
| ---------- | ----------------------- | ---------- |
| `baseUrl`  | 相对 URL 的基础地址     | 无         |
| `timeout`  | 默认超时（毫秒）        | `10000`    |
| `headless` | 是否无头运行            | `true`     |
| `viewport` | 视口尺寸，如 `1280x720` | 浏览器默认 |

### 参数（`<parameter>`）

`<parameter name="..." value="..." />` 在 XML 中直接声明参数（也支持把值写在节点文本中：`<parameter name="USER">admin</parameter>`）。Python 解析时会自动读取所有 `<parameter>` 节点，并把根节点属性、步骤属性、步骤文本中的 `${NAME}` 替换为对应值。

- 参数可写在根节点（全局生效）或 `<case>` 内（仅覆盖该用例，优先级高于全局）。
- 参数值中可引用前面已声明的参数或环境变量，例如 `<parameter name="URL" value="https://${HOST}/api" />`。
- 未声明的 `${NAME}` 会自动回退到同名环境变量；两者都不存在则报 `XmlConfigError`。
- 优先级：运行时 `parameters` 覆盖 > `<case>` 内 `<parameter>` > 根节点 `<parameter>` > 环境变量。
- 旧版 `<var>` 节点仍兼容，等价于 `<parameter>`。

`<case name="...">` 定义用例，内部按顺序执行 `<step>`；若直接把 `<step>` 写在根节点下，则视为名为 `default` 的单用例。

### 支持的 action

| action              | 必填属性            | 说明                                                  |
| ------------------- | ------------------- | ----------------------------------------------------- |
| `goto`              | `url`（或 `value`） | 打开页面，支持相对 `baseUrl` 的路径；可选 `waitUntil` |
| `click`             | `selector`          | 点击；可选 `button`、`clickCount`                     |
| `dblclick`          | `selector`          | 双击                                                  |
| `fill`              | `selector`、`value` | 清空并填入文本                                        |
| `type`              | `selector`、`value` | 逐字输入                                              |
| `press`             | `key`（或 `value`） | 按键；提供 `selector` 时先聚焦该元素                  |
| `select`            | `selector`、`value` | 下拉选择                                              |
| `check` / `uncheck` | `selector`          | 勾选 / 取消勾选                                       |
| `wait`              | `ms`（或 `value`）  | 等待毫秒，默认 500                                    |
| `waitForSelector`   | `selector`          | 等待元素可见                                          |
| `waitForURL`        | `value`             | 等待 URL 匹配（glob）                                 |
| `assertText`        | `selector`、`value` | 断言文本包含（设 `exact="true"` 时精确匹配）          |
| `assertVisible`     | `selector`          | 断言元素可见                                          |
| `assertTitle`       | `value`             | 断言页面标题包含                                      |
| `assertURL`         | `value`             | 断言当前 URL 包含或匹配 glob                          |
| `screenshot`        | 无                  | 截图；可选 `path`、`fullPage`                         |
| `close`             | 无                  | 关闭当前页面                                          |

所有步骤都支持可选 `timeout`（毫秒）覆盖默认值。action 名称忽略大小写、下划线和连字符（例如 `assert_text` 等价于 `assertText`）。

## 测试

```bash
python -m unittest discover -s tests -v
```
