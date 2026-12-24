-- AP-176：通用「系统变量表」（单表 key/value）。所有系统级变量统一存放在本表，不再为每个变量单独建表。
CREATE TABLE IF NOT EXISTS [SystemVariables] (
    [Key] TEXT NOT NULL CONSTRAINT [PK_SystemVariables] PRIMARY KEY,
    [Value] TEXT NOT NULL,
    [UpdatedAtUtc] TEXT NOT NULL
);
