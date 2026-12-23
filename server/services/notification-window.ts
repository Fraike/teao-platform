export type NotificationWindow = 'groups' | { type: string; title: string; offset: number } | undefined;

// The query supplies a permission-filtered source with stable id, time and title columns.
export function notificationWindow(source: string, view: NotificationWindow) {
  const order = 'ORDER BY time DESC, id';
  if (view === 'groups') return {
    sql: `SELECT * FROM (SELECT *, count(*) OVER (PARTITION BY title) AS groupSize,
      row_number() OVER (PARTITION BY title ${order}) AS position FROM (${source}))
      WHERE position=1 ${order}`,
    params: {},
  };
  if (view) return {
    sql: `SELECT * FROM (${source}) WHERE title=@groupTitle ${order} LIMIT 10 OFFSET @offset`,
    params: { groupTitle: view.title, offset: view.offset },
  };
  return { sql: `${source} ${order} LIMIT 20`, params: {} };
}
