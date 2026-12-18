// 줄을 한도 안의 묶음으로 나눈다. 줄 중간에서는 나누지 않는다.
// rows: [{text, item, newGroup?}] → [{text, rows}]
export function packLines(rows, { limit, gap = '\n', groupGap = gap }) {
  const pages = [];
  let page = null;
  for (const row of rows) {
    const joint = page ? (row.newGroup ? groupGap : gap) : '';
    if (page && page.text.length + joint.length + row.text.length <= limit) {
      page.text += joint + row.text;
      page.rows.push(row);
    } else {
      page = { text: row.text, rows: [row] };
      pages.push(page);
    }
  }
  return pages;
}
