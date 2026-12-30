// Read-only evidence report. A successful inspect call is never a write test.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const tools = require("../mcp-tools.json");
const names = new Set(tools.map(t => t.name));
assert.equal(names.size,tools.length);
const passed = {inspect:new Set(),CLI:new Set()};
const read = file => fs.readFileSync(path.join(__dirname,file),"utf8").replaceAll("\r\n","\n");
for(const line of read("access-30fbccf.txt").trim().split("\n")){
  const match = /^PASS (CLI|inspect) ([a-z_]+)$/.exec(line);
  assert(match,line);
  const [,channel,name] = match;
  assert(names.has(name) && !passed[channel].has(name),line);
  passed[channel].add(name);
}
assert.deepEqual(new Set([...passed.CLI,"cancel"]),passed.inspect);
assert.equal(passed.CLI.size,48);
const tasks = new Set(JSON.parse(read("tasks-30fbccf.json")).results.map(r => r.name));
assert.deepEqual(tasks,new Set(tools.filter(t=>t.execution?.taskSupport==="optional").map(t=>t.name)));
const selectors = {
  preview:{to:"Disabled"}, snapshot:{action:"list"},performance:{action:"history"},
  privacy_profile:{preset:"background",action:"preview"},restore_selected:{action:"preview"},
  rollback:{action:"list"},knowledge_update:{action:"status"},validate_plan:{to:"Disabled"},
};
const rows = [];
let variants = 0;
for(const {name,inputSchema} of tools){
  const enums = Object.entries(inputSchema.properties).filter(([,v])=>v.enum);
  const params = enums.map(([k,v])=>{
    variants += v.enum.length;
    return k+" = "+v.enum.join(", ");
  }).join("<br>");
  const tested = Object.entries(selectors[name]??{}).map(([k,v])=>{
    assert(inputSchema.properties[k].enum.includes(v));
    return k+"="+v;
  }).join(", ");
  rows.push(["\u0060"+name+"\u0060",params||"—",
    passed.inspect.has(name)?"✓":"—",passed.CLI.has(name)?"✓":"—",
    tested||"—",tasks.has(name)?"✓":"—"].join(" | "));
}
const output = [
  "# Матрица проверок 30fbccf","",
  tools.length+" инструмента. Значений перечислимых параметров по всем схемам — "+variants+". Комбинации параметров здесь не подсчитываются.","",
  "✓ означает один успешный сценарий в [режиме чтения](access-30fbccf.txt) или [фоновом тесте](tasks-30fbccf.json). Прочерк означает отсутствие свидетельства в этих двух прогонах. Другие испытания описаны в [протоколе](ACCEPTANCE-2.0.0.md).",
  "Сравнение CLI и MCP проверяет структуру ответа и отдельные поля. Варианты из столбца параметров не засчитываются автоматически. Локальные подтверждения и прямой запуск из UI проверяются отдельно.","",
  "Инструмент | Параметры | MCP | CLI | Явный вариант в inspect | Задача",
  "--- | --- | --- | --- | --- | ---", ...rows,"",
].join("\n");
if(process.argv.includes("--check"))assert.equal(read("MATRIX-30fbccf.md"),output);
else process.stdout.write(output);
