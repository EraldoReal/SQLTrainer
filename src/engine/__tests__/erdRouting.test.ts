import { describe, expect, it } from 'vitest';
import { routeConnector, type Rect } from '@/components/erd/router';
import { generateSqlFromErd, normalizeErdModel, DEFAULT_ERD_MODEL } from '../erdToSql';

/** True if an axis-parallel segment of the route runs through the card. */
function runsThrough(points: [number, number][], r: Rect): boolean {
  return points.slice(1).some(([bx, by], i) => {
    const [ax, ay] = points[i];
    return (
      Math.max(ax, bx) > r.x + 1 &&
      Math.min(ax, bx) < r.x + r.width - 1 &&
      Math.max(ay, by) > r.y + 1 &&
      Math.min(ay, by) < r.y + r.height - 1
    );
  });
}

const card = (x: number, y: number): Rect => ({ x, y, width: 200, height: 150 });
const port = (r: Rect) => ({ x: r.x, width: r.width, y: r.y + 60 });

describe('connector routing', () => {
  it.each<[string, Rect, Rect, Rect]>([
    ['table in between horizontally', card(40, 100), card(700, 100), card(370, 80)],
    ['table in between vertically', card(300, 40), card(300, 600), card(300, 320)],
    ['diagonal with a blocker', card(40, 40), card(700, 500), card(370, 270)],
    ['stacked on the left edge', card(16, 40), card(16, 300), card(300, 100)],
  ])('avoids a %s', (_, a, b, blocker) => {
    const obstacles = [a, b, blocker];
    const { points } = routeConnector(port(a), port(b), obstacles);
    for (const rect of obstacles) expect(runsThrough(points, rect)).toBe(false);
    for (let i = 1; i < points.length; i++) {
      expect(points[i][0] === points[i - 1][0] || points[i][1] === points[i - 1][1]).toBe(true);
    }
  });

  it('draws a self reference outside the table', () => {
    const a = card(100, 100);
    const { points } = routeConnector(port(a), { ...port(a), y: 200 }, [a]);
    expect(runsThrough(points, a)).toBe(false);
  });
});

describe('custom foreign key names', () => {
  const [relation] = DEFAULT_ERD_MODEL.relations;

  it('uses the chosen name for 1:n and survives import', () => {
    const model = normalizeErdModel({
      entities: DEFAULT_ERD_MODEL.entities,
      relations: [{ ...relation, fkName: 'verfasser nr' }],
    })!;
    const sql = generateSqlFromErd(model.entities, model.relations, 'mysql');
    expect(sql).toContain('FOREIGN KEY (verfasser_nr) REFERENCES autor(id)');
  });

  it('uses both chosen names for n:m', () => {
    const sql = generateSqlFromErd(
      DEFAULT_ERD_MODEL.entities,
      [{ ...relation, cardinality: 'N:M', fkName: 'a_nr', fkName2: 'b_nr' }],
      'mysql'
    );
    expect(sql).toContain('PRIMARY KEY (a_nr, b_nr)');
  });

  it('turns an existing column into the foreign key without duplicating it', () => {
    const sql = generateSqlFromErd(
      DEFAULT_ERD_MODEL.entities,
      [{ ...relation, fkName: 'erscheinungsjahr' }],
      'mysql'
    );
    expect(sql.match(/^\s+erscheinungsjahr /gm)).toHaveLength(1);
    expect(sql).toContain('FOREIGN KEY (erscheinungsjahr)');
  });
});
