import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Database,
  Download,
  GripVertical,
  KeyRound,
  Network,
  Plus,
  RotateCcw,
  Save,
  Table2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_ERD_MODEL,
  generateSqlFromErd,
  junctionColumnNames,
  normalizeErdModel,
  resolveForeignKeys,
  sanitizeIdentifier,
  type ErdCardinality,
  type ErdColumn,
  type ErdEntity,
  type ErdModel,
  type ErdRelation,
} from '@/engine/erdToSql';
import type { Language } from '@/i18n/translations';
import {
  createErdModelId,
  getSavedErdModel,
  saveErdModel,
  type SavedErdModel,
} from '@/utils/savedErdStore';
import { ErdToolPalette, type ErdTool } from './erd/ErdToolPalette';
import { ErdConnector } from './erd/ErdConnector';
import { CommitInput } from './erd/CommitInput';
import { routeConnector, type Rect } from './erd/router';

export interface ErdDesignerProps {
  language: Language;
  onCreateDatabase: (sql: string, dbName: string) => void;
  onBack?: () => void;
  activeModel?: SavedErdModel | null;
  onSavedModelsChange?: () => void;
}

const STORAGE_KEY = 'sqltrainer_erd_model_v1';
const EMPTY_MODEL: ErdModel = { entities: [], relations: [] };
const CARD_WIDTH = 320;
const CARD_HEADER_HEIGHT = 42;
const CARD_ROW_HEIGHT = 34;
const CARD_FOOTER_HEIGHT = 36;
const JUNCTION_CARD_WIDTH = 236;
const JUNCTION_HEADER_HEIGHT = 52;
const JUNCTION_ROW_HEIGHT = 30;
const JUNCTION_CARD_HEIGHT = JUNCTION_HEADER_HEIGHT + 2 * JUNCTION_ROW_HEIGHT + 4;

const COLUMN_TYPES = [
  'INT',
  'VARCHAR(255)',
  'VARCHAR(100)',
  'TEXT',
  'DECIMAL(10,2)',
  'DATE',
  'DATETIME',
  'BOOLEAN',
];

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** The last unsaved diagram, offered for restoring in an empty designer. */
function loadDraft(): ErdModel | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const normalized = raw ? normalizeErdModel(JSON.parse(raw)) : null;
    return normalized && normalized.entities.length > 0 ? normalized : null;
  } catch {
    return null;
  }
}

function estimateCardHeight(entity: ErdEntity, foreignKeyRows = 0): number {
  const rows = Math.max(1, entity.columns.length + foreignKeyRows);
  return CARD_HEADER_HEIGHT + rows * CARD_ROW_HEIGHT + CARD_FOOTER_HEIGHT;
}

/** Vertical centre of a column row on the canvas. */
function rowCenter(entity: ErdEntity, row: number): number {
  return entity.y + 1 + CARD_HEADER_HEIGHT + row * CARD_ROW_HEIGHT + CARD_ROW_HEIGHT / 2;
}

/** Nearest vertical position at which a junction card at `x` covers no other card. */
function freeSpotY(x: number, y: number, cards: Rect[]): number {
  const isFree = (top: number) =>
    cards.every(
      (c) =>
        x >= c.x + c.width + 40 ||
        x + JUNCTION_CARD_WIDTH + 40 <= c.x ||
        top >= c.y + c.height + 40 ||
        top + JUNCTION_CARD_HEIGHT + 40 <= c.y
    );
  for (let offset = 0; offset < 4000; offset += 20) {
    if (isFree(y + offset)) return y + offset;
    if (y - offset >= 16 && isFree(y - offset)) return y - offset;
  }
  return y;
}

interface JunctionCardInfo {
  relationId: string;
  tableName: string;
  fromEntity: ErdEntity;
  toEntity: ErdEntity;
  col1Name: string;
  col2Name: string;
  x: number;
  y: number;
  label?: string;
}

function getPrimaryKeyColumnName(entity: ErdEntity): string {
  const pk = entity.columns.find((c) => c.primaryKey);
  return sanitizeIdentifier(pk?.name ?? '', 'id');
}

export const ErdDesigner: React.FC<ErdDesignerProps> = ({
  language,
  onCreateDatabase,
  onBack,
  activeModel,
  onSavedModelsChange,
}) => {
  const isDe = language === 'de';
  const defaultDbName = isDe ? 'mein_projekt' : 'my_project';

  const [model, setModel] = useState<ErdModel>(() =>
    activeModel
      ? { entities: activeModel.entities, relations: activeModel.relations }
      : EMPTY_MODEL
  );
  const [draft] = useState<ErdModel | null>(() => (activeModel ? null : loadDraft()));
  const [dbName, setDbName] = useState<string>(() => activeModel?.name ?? defaultDbName);
  const [currentModelId, setCurrentModelId] = useState<string | null>(
    () => activeModel?.id ?? null
  );
  const [copied, setCopied] = useState(false);
  const [modelSaved, setModelSaved] = useState(false);
  const [jsonError, setJsonError] = useState<string | null>(null);

  // Drawing tools and connectors
  const [tool, setTool] = useState<ErdTool>('select');
  const [linkFromId, setLinkFromId] = useState<string | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [selectedRelationId, setSelectedRelationId] = useState<string | null>(null);
  const linkDragRef = useRef<string | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const panRef = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  // Dragging state
  const dragRef = useRef<{
    entityId: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    frame: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Load activeModel when prop changes
  useEffect(() => {
    if (activeModel) {
      setModel({
        entities: activeModel.entities,
        relations: activeModel.relations,
      });
      setDbName(activeModel.name);
      setCurrentModelId(activeModel.id);
      setJsonError(null);
    } else if (activeModel === null) {
      setCurrentModelId(null);
    }
  }, [activeModel]);

  // Persist to localStorage
  useEffect(() => {
    // An untouched empty designer must not discard the previous draft
    if (model.entities.length === 0) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(model));
    } catch {
      // Ignore storage quota errors
    }
  }, [model]);

  const cancelLink = () => {
    linkDragRef.current = null;
    setLinkFromId(null);
    setPointer(null);
  };

  const selectTool = (next: ErdTool) => {
    cancelLink();
    setSelectedRelationId(null);
    setTool(next);
  };

  /** `childId` receives the foreign key referencing `parentId`. */
  const connect = (childId: string, parentId: string, cardinality: ErdCardinality) => {
    const relation: ErdRelation = {
      id: createId('rel'),
      fromEntityId: parentId,
      toEntityId: childId,
      cardinality,
    };
    setModel((prev) => ({ ...prev, relations: [...prev.relations, relation] }));
    setSelectedRelationId(relation.id);
  };
  const connectRef = useRef(connect);
  connectRef.current = connect;
  const toolRef = useRef(tool);
  toolRef.current = tool;

  /** Empty canvas or the line layer, but not an icon inside a table card. */
  const isCanvasBackground = (e: React.SyntheticEvent) =>
    e.target === e.currentTarget || (e.target as Element).hasAttribute('data-erd-lines');

  const canvasPoint = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  /** Click on a table while a relationship tool is active. */
  const handlePickEntity = (entityId: string) => {
    if (tool === 'select' || tool === 'table') return;
    if (!linkFromId) {
      setLinkFromId(entityId);
      return;
    }
    // For n:m the first click names the junction table first; otherwise it receives the key
    if (tool === 'N:M') connect(entityId, linkFromId, tool);
    else connect(linkFromId, entityId, tool);
    cancelLink();
    setTool('select');
  };

  const handleStartLink = (e: React.PointerEvent, entityId: string) => {
    e.preventDefault();
    linkDragRef.current = entityId;
    setLinkFromId(entityId);
    setPointer(canvasPoint(e.clientX, e.clientY));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        cancelLink();
        setTool('select');
        setSelectedRelationId(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRelationId) {
        e.preventDefault();
        handleDeleteRelation(selectedRelationId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Global pointer drag listeners
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (canvasRef.current) {
        const rect = canvasRef.current.getBoundingClientRect();
        if (linkDragRef.current) {
          setPointer({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        }
      }
      const drag = dragRef.current;
      if (!drag) return;
      // A release outside the window never reaches us: stop dragging once no button is held
      if (e.buttons === 0) {
        dragRef.current = null;
        return;
      }
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      // Coalesce moves: the line routing is recomputed for every model change
      if (drag.frame) return;
      drag.frame = window.requestAnimationFrame(() => {
        const current = dragRef.current;
        if (!current) return;
        current.frame = 0;
        const nextX = Math.max(16, Math.round(current.origX + current.lastX - current.startX));
        const nextY = Math.max(16, Math.round(current.origY + current.lastY - current.startY));
        setModel((prev) => ({
          ...prev,
          entities: prev.entities.map((ent) =>
            ent.id === current.entityId && (ent.x !== nextX || ent.y !== nextY)
              ? { ...ent, x: nextX, y: nextY }
              : ent
          ),
        }));
      });
    };

    const handlePointerUp = (e: PointerEvent) => {
      const finished = dragRef.current;
      if (finished) {
        if (finished.frame) window.cancelAnimationFrame(finished.frame);
        // Apply the last pointer position that the pending frame would have used
        const finalX = Math.max(16, Math.round(finished.origX + finished.lastX - finished.startX));
        const finalY = Math.max(16, Math.round(finished.origY + finished.lastY - finished.startY));
        setModel((prev) => ({
          ...prev,
          entities: prev.entities.map((ent) =>
            ent.id === finished.entityId && (ent.x !== finalX || ent.y !== finalY)
              ? { ...ent, x: finalX, y: finalY }
              : ent
          ),
        }));
      }
      dragRef.current = null;
      const sourceId = linkDragRef.current;
      if (!sourceId) return;
      linkDragRef.current = null;
      setPointer(null);
      setLinkFromId(null);
      if (e.type === 'pointercancel') return;
      const targetId = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-entity-id]')
        ?.getAttribute('data-entity-id');
      if (targetId && targetId !== sourceId) {
        const current = toolRef.current;
        connectRef.current(
          sourceId,
          targetId,
          current === 'select' || current === 'table' ? '1:N' : current
        );
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, []);

  const generatedSql = useMemo(
    () => generateSqlFromErd(model.entities, model.relations, 'mysql'),
    [model.entities, model.relations]
  );

  const handleStartDrag = (e: React.PointerEvent, entity: ErdEntity) => {
    e.preventDefault();
    dragRef.current = {
      entityId: entity.id,
      startX: e.clientX,
      startY: e.clientY,
      origX: entity.x,
      origY: entity.y,
      lastX: e.clientX,
      lastY: e.clientY,
      frame: 0,
    };
  };

  const handleAddEntity = (position?: { x: number; y: number }) => {
    const idx = model.entities.length + 1;
    const offset = (model.entities.length % 5) * 40;
    const newEntity: ErdEntity = {
      id: createId('ent'),
      name: `tabelle_${idx}`,
      x: position ? Math.max(16, Math.round(position.x)) : 60 + offset + ((model.entities.length % 3) * 430),
      y: position ? Math.max(16, Math.round(position.y)) : 60 + offset + (Math.floor(model.entities.length / 3) * 250),
      columns: [
        {
          id: createId('col'),
          name: 'id',
          type: 'INT',
          primaryKey: true,
          autoIncrement: true,
          notNull: true,
          unique: false,
        },
        {
          id: createId('col'),
          name: 'bezeichnung',
          type: 'VARCHAR(100)',
          primaryKey: false,
          autoIncrement: false,
          notNull: true,
          unique: false,
        },
      ],
    };
    setModel((prev) => ({
      ...prev,
      entities: [...prev.entities, newEntity],
    }));
  };

  const handleDeleteEntity = (entityId: string) => {
    setModel((prev) => ({
      entities: prev.entities.filter((e) => e.id !== entityId),
      relations: prev.relations.filter(
        (r) => r.fromEntityId !== entityId && r.toEntityId !== entityId
      ),
    }));
  };

  const handleRenameEntity = (entityId: string, name: string) => {
    setModel((prev) => ({
      ...prev,
      entities: prev.entities.map((e) => (e.id === entityId ? { ...e, name } : e)),
    }));
  };

  const handleAddColumn = (entityId: string) => {
    setModel((prev) => ({
      ...prev,
      entities: prev.entities.map((e) => {
        if (e.id !== entityId) return e;
        const newCol: ErdColumn = {
          id: createId('col'),
          name: `spalte_${e.columns.length + 1}`,
          type: 'VARCHAR(100)',
          primaryKey: false,
          autoIncrement: false,
          notNull: false,
          unique: false,
        };
        return { ...e, columns: [...e.columns, newCol] };
      }),
    }));
  };

  const handleUpdateColumn = (
    entityId: string,
    columnId: string,
    patch: Partial<ErdColumn>
  ) => {
    setModel((prev) => ({
      ...prev,
      entities: prev.entities.map((e) => {
        if (e.id !== entityId) return e;
        return {
          ...e,
          columns: e.columns.map((c) => (c.id === columnId ? { ...c, ...patch } : c)),
        };
      }),
    }));
  };

  const handleDeleteColumn = (entityId: string, columnId: string) => {
    setModel((prev) => ({
      ...prev,
      entities: prev.entities.map((e) => {
        if (e.id !== entityId) return e;
        return { ...e, columns: e.columns.filter((c) => c.id !== columnId) };
      }),
    }));
  };

  const handleUpdateRelation = (relationId: string, patch: Partial<ErdRelation>) => {
    setModel((prev) => ({
      ...prev,
      relations: prev.relations.map((r) => (r.id === relationId ? { ...r, ...patch } : r)),
    }));
  };

  const handleDeleteRelation = (relationId: string) => {
    setSelectedRelationId(null);
    setModel((prev) => ({
      ...prev,
      relations: prev.relations.filter((r) => r.id !== relationId),
    }));
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(generatedSql);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard is unavailable
    }
  };

  const handleSaveModel = () => {
    const trimmedName = dbName.trim() || defaultDbName;
    const now = Date.now();
    const existingId = currentModelId ?? activeModel?.id ?? null;
    const existing = existingId ? getSavedErdModel(existingId) : null;
    const saved = saveErdModel({
      id: existing ? existing.id : createErdModelId(),
      name: trimmedName,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
      entities: model.entities,
      relations: model.relations,
    });
    setCurrentModelId(saved.id);
    setModelSaved(true);
    window.setTimeout(() => setModelSaved(false), 1800);
    onSavedModelsChange?.();
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(model, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dbName.trim() || 'erd-modell'}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setJsonError(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const normalized = normalizeErdModel(JSON.parse(String(reader.result)));
        if (!normalized) {
          throw new Error('Invalid ERD JSON');
        }
        setModel(normalized);
      } catch {
        setJsonError(
          isDe
            ? 'Ungültige ER-Modell-JSON-Datei.'
            : 'Invalid ER model JSON file.'
        );
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const replaceModel = (next: ErdModel) => {
    selectTool('select');
    setModel(next);
    setJsonError(null);
  };

  const handleReset = () => {
    // The cleared diagram stays available as a draft until a new table is added
    replaceModel(EMPTY_MODEL);
    setCurrentModelId(null);
  };

  const entityMap = useMemo(() => {
    const map = new Map<string, ErdEntity>();
    for (const ent of model.entities) {
      map.set(ent.id, ent);
    }
    return map;
  }, [model.entities]);

  /** Foreign key columns the relations add to each table, as Workbench shows them. */
  const foreignKeyRows = useMemo(() => {
    const { fksByEntityId } = resolveForeignKeys(model.entities, model.relations);
    const map = new Map<string, { name: string; type: string; relationId: string }[]>();
    for (const entity of model.entities) {
      const existing = new Set(
        entity.columns.map((c) => sanitizeIdentifier(c.name, '').toLowerCase())
      );
      map.set(
        entity.id,
        (fksByEntityId.get(entity.id) ?? [])
          .filter((fk) => !existing.has(fk.columnName.toLowerCase()))
          .map((fk) => ({ name: fk.columnName, type: fk.columnType, relationId: fk.relationId }))
      );
    }
    return map;
  }, [model.entities, model.relations]);

  /** Column name used by each 1:1 / 1:n relation in its child table. */
  const fkNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const list of resolveForeignKeys(model.entities, model.relations).fksByEntityId.values()) {
      for (const fk of list) map.set(fk.relationId, fk.columnName);
    }
    return map;
  }, [model.entities, model.relations]);

  const heightOf = (entity: ErdEntity) =>
    estimateCardHeight(entity, foreignKeyRows.get(entity.id)?.length ?? 0);

  const junctionCards = useMemo<JunctionCardInfo[]>(() => {
    const cards: JunctionCardInfo[] = [];
    const fkCounts = new Map(Array.from(foreignKeyRows, ([id, rows]) => [id, rows.length]));
    for (const rel of model.relations) {
      if (rel.cardinality !== 'N:M') continue;
      const fromEnt = entityMap.get(rel.fromEntityId);
      const toEnt = entityMap.get(rel.toEntityId);
      if (!fromEnt || !toEnt) continue;

      const fromName = sanitizeIdentifier(fromEnt.name, 'tabelle_1');
      const toName = sanitizeIdentifier(toEnt.name, 'tabelle_2');
      const fromPk = getPrimaryKeyColumnName(fromEnt);
      const toPk = getPrimaryKeyColumnName(toEnt);

      const isSelfRef = fromEnt.id === toEnt.id;
      const tableName = isSelfRef ? `${fromName}_${fromName}_rel` : `${fromName}_${toName}`;
      const [col1Name, col2Name] = junctionColumnNames(
        rel,
        `${fromName}_${fromPk}`,
        `${toName}_${toPk}`
      );

      const fromH = estimateCardHeight(fromEnt);
      const toH = estimateCardHeight(toEnt);

      let x: number;
      let y: number;
      if (isSelfRef) {
        x = fromEnt.x + CARD_WIDTH + 64;
        y = Math.max(16, Math.round(fromEnt.y + fromH / 2 - JUNCTION_CARD_HEIGHT / 2));
      } else {
        const fromCenterX = fromEnt.x + CARD_WIDTH / 2;
        const fromCenterY = fromEnt.y + fromH / 2;
        const toCenterX = toEnt.x + CARD_WIDTH / 2;
        const toCenterY = toEnt.y + toH / 2;
        x = Math.max(16, Math.round((fromCenterX + toCenterX) / 2 - JUNCTION_CARD_WIDTH / 2));
        y = Math.max(16, Math.round((fromCenterY + toCenterY) / 2 - JUNCTION_CARD_HEIGHT / 2));
      }

      // Junction tables must not cover any table or another junction table
      y = freeSpotY(x, y, [
        ...model.entities.map((e) => ({ x: e.x, y: e.y, width: CARD_WIDTH + 2, height: estimateCardHeight(e, fkCounts.get(e.id) ?? 0) })),
        ...cards.map((c) => ({ x: c.x, y: c.y, width: JUNCTION_CARD_WIDTH, height: JUNCTION_CARD_HEIGHT })),
      ]);

      cards.push({
        relationId: rel.id,
        tableName,
        fromEntity: fromEnt,
        toEntity: toEnt,
        col1Name,
        col2Name,
        x,
        y,
        label: rel.label,
      });
    }
    return cards;
  }, [model.entities, model.relations, entityMap, foreignKeyRows]);

  const junctionMap = useMemo(() => {
    const map = new Map<string, JunctionCardInfo>();
    for (const card of junctionCards) {
      map.set(card.relationId, card);
    }
    return map;
  }, [junctionCards]);

  const canvasWidth = useMemo(() => {
    const maxEntityX = model.entities.reduce(
      (acc, e) => Math.max(acc, e.x + CARD_WIDTH + 1600),
      4000
    );
    const maxJunctionX = junctionCards.reduce(
      (acc, j) => Math.max(acc, j.x + JUNCTION_CARD_WIDTH + 1600),
      4000
    );
    return Math.max(4000, maxEntityX, maxJunctionX);
  }, [model.entities, junctionCards]);

  const canvasHeight = useMemo(() => {
    const maxEntityY = model.entities.reduce(
      (acc, e) => Math.max(acc, e.y + heightOf(e) + 1200),
      3000
    );
    const maxJunctionY = junctionCards.reduce(
      (acc, j) => Math.max(acc, j.y + JUNCTION_CARD_HEIGHT + 1200),
      3000
    );
    return Math.max(3000, maxEntityY, maxJunctionY);
  }, [model.entities, junctionCards, foreignKeyRows]);

  /** Lines between the tables, attached to the key rows they connect. */
  const obstacles: Rect[] = [
    ...model.entities.map((e) => ({ x: e.x, y: e.y, width: CARD_WIDTH + 2, height: heightOf(e) + 2 })),
    ...junctionCards.map((j) => ({ x: j.x, y: j.y, width: JUNCTION_CARD_WIDTH, height: JUNCTION_CARD_HEIGHT })),
  ];
  const usedSegments = new Set<string>();
  const connectors = model.relations.flatMap((rel) => {
    const parent = entityMap.get(rel.fromEntityId);
    const child = entityMap.get(rel.toEntityId);
    if (!parent || !child) return [];
    const port = (e: ErdEntity, y: number) => ({ x: e.x, width: CARD_WIDTH + 2, y });
    const pkRow = (e: ErdEntity) => rowCenter(e, Math.max(0, e.columns.findIndex((c) => c.primaryKey)));
    const title = `${parent.name} – ${child.name} (${rel.cardinality})`;
    const shared = {
      title,
      selected: rel.id === selectedRelationId,
      onSelect: () => {
        if (tool === 'select' || tool === 'table') setSelectedRelationId(rel.id);
      },
    };

    if (rel.cardinality === 'N:M') {
      const junction = junctionMap.get(rel.id);
      if (!junction) return [];
      return [parent, child].map((entity, index) => {
        const junctionY =
          junction.y + 2 + JUNCTION_HEADER_HEIGHT + index * JUNCTION_ROW_HEIGHT + JUNCTION_ROW_HEIGHT / 2;
        const route = routeConnector(
          port(entity, pkRow(entity) + (parent === child ? index * 10 : 0)),
          { x: junction.x, width: JUNCTION_CARD_WIDTH, y: junctionY },
          obstacles,
          usedSegments
        );
        return (
          <ErdConnector
            key={`${rel.id}_${index}`}
            {...shared}
            route={route}
            fromMany={false}
            toMany
            dashed
            label={index === 0 ? rel.label : undefined}
          />
        );
      });
    }

    const fkIndex = foreignKeyRows.get(child.id)?.findIndex((fk) => fk.relationId === rel.id) ?? -1;
    // Without a generated row the key lives in one of the table's own columns
    const columnIndex = child.columns.findIndex(
      (c) => sanitizeIdentifier(c.name, '').toLowerCase() === fkNames.get(rel.id)?.toLowerCase()
    );
    const childRow = fkIndex !== -1 ? child.columns.length + fkIndex : Math.max(0, columnIndex);
    return [
      <ErdConnector
        key={rel.id}
        {...shared}
        route={routeConnector(
          port(parent, pkRow(parent)),
          port(child, rowCenter(child, childRow)),
          obstacles,
          usedSegments
        )}
        fromMany={false}
        toMany={rel.cardinality === '1:N'}
        label={rel.label}
      />,
    ];
  });

  const linkSource = linkFromId ? entityMap.get(linkFromId) : undefined;
  const selectedRelation = model.relations.find((r) => r.id === selectedRelationId);
  const isRelationTool = tool !== 'select' && tool !== 'table';
  const hint = isRelationTool
    ? !linkFromId
      ? tool === 'N:M'
        ? isDe ? 'Erste Tabelle anklicken' : 'Click the first table'
        : isDe ? '1. Tabelle anklicken, die den Fremdschlüssel bekommt' : '1. Click the table that gets the foreign key'
      : tool === 'N:M'
        ? isDe ? 'Zweite Tabelle anklicken' : 'Click the second table'
        : isDe ? '2. Referenzierte Tabelle (Primärschlüssel) anklicken' : '2. Click the referenced table (primary key)'
    : tool === 'table'
      ? isDe ? 'Auf die Zeichenfläche klicken, um eine Tabelle zu setzen' : 'Click the canvas to place a table'
      : null;

  return (
    <div className="flex flex-col h-full w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {isDe ? 'Zurück' : 'Back'}
            </button>
          )}
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h1 className="text-sm font-semibold tracking-tight">
              {isDe ? 'ER-Modell-Designer' : 'ER Diagram Designer'}
            </h1>
          </div>

          <div className="h-4 w-px bg-slate-200 dark:bg-slate-700 mx-1 hidden sm:block" />

          <button
            type="button"
            onClick={() => handleAddEntity()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {isDe ? 'Tabelle hinzufügen' : 'Add Table'}
          </button>

        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title={isDe ? 'ER-Modell speichern (.json)' : 'Save ER model (.json)'}
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden md:inline">
              {isDe ? 'ER-Modell speichern (.json)' : 'Save ER Model (.json)'}
            </span>
            <span className="md:hidden">.json</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title={isDe ? 'ER-Modell laden (.json)' : 'Load ER model (.json)'}
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden md:inline">
              {isDe ? 'ER-Modell laden (.json)' : 'Load ER Model (.json)'}
            </span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportJson}
            className="hidden"
          />

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
            title={isDe ? 'Neues, leeres Modell beginnen' : 'Start a new, empty model'}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isDe ? 'Leeren' : 'Clear'}</span>
          </button>
        </div>
      </div>

      {jsonError && (
        <div className="px-4 py-1.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {jsonError}
        </div>
      )}

      {/* Main Split: Canvas + Live SQL Panel */}
      <div className="flex flex-col lg:flex-row flex-1 min-h-0 overflow-hidden">
        <ErdToolPalette isDe={isDe} tool={tool} onSelect={selectTool} />

        {/* Interactive ER Canvas */}
        <div className="flex-1 flex flex-col min-w-0 min-h-[360px] relative">
          {hint && (
            <div className="px-3 py-1.5 text-xs font-medium bg-blue-600 text-white shrink-0">
              {hint} · Esc {isDe ? 'bricht ab' : 'cancels'}
            </div>
          )}

          {selectedRelation && (
            <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 text-xs bg-blue-50 dark:bg-blue-950/40 border-b border-blue-200 dark:border-blue-900 shrink-0">
              <span className="font-mono font-semibold">
                {entityMap.get(selectedRelation.fromEntityId)?.name} – {entityMap.get(selectedRelation.toEntityId)?.name}
              </span>
              {(['1:1', '1:N', 'N:M'] as ErdCardinality[]).map((cardinality) => (
                <button
                  key={cardinality}
                  type="button"
                  aria-pressed={selectedRelation.cardinality === cardinality}
                  onClick={() => handleUpdateRelation(selectedRelation.id, { cardinality })}
                  className={`px-2 py-0.5 rounded border font-mono font-semibold cursor-pointer ${
                    selectedRelation.cardinality === cardinality
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                  }`}
                >
                  {cardinality.toLowerCase()}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  handleUpdateRelation(selectedRelation.id, {
                    fromEntityId: selectedRelation.toEntityId,
                    toEntityId: selectedRelation.fromEntityId,
                    // A custom key name belongs to the old target; n:m names move with their tables
                    fkName: selectedRelation.cardinality === 'N:M' ? selectedRelation.fkName2 : undefined,
                    fkName2: selectedRelation.cardinality === 'N:M' ? selectedRelation.fkName : undefined,
                  })
                }
                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer"
              >
                {isDe ? 'Richtung tauschen' : 'Swap direction'}
              </button>
              {selectedRelation.cardinality === 'N:M' ? (
                (() => {
                  const junction = junctionMap.get(selectedRelation.id);
                  if (!junction) return null;
                  return ([['fkName', junction.col1Name], ['fkName2', junction.col2Name]] as const).map(
                    ([field, name], index) => (
                      <label key={`${selectedRelation.id}_${field}`} className="flex items-center gap-1">
                        FK {index + 1}:
                        <CommitInput
                          value={name}
                          onCommit={(next) => handleUpdateRelation(selectedRelation.id, { [field]: next || undefined })}
                          className="w-36 px-2 py-0.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </label>
                    )
                  );
                })()
              ) : (
                <label key={selectedRelation.id} className="flex items-center gap-1">
                  {isDe ? 'Fremdschlüssel:' : 'Foreign key:'}
                  <CommitInput
                    value={fkNames.get(selectedRelation.id) ?? ''}
                    onCommit={(next) => handleUpdateRelation(selectedRelation.id, { fkName: next || undefined })}
                    className="w-40 px-2 py-0.5 font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </label>
              )}
              <input
                type="text"
                value={selectedRelation.label ?? ''}
                onChange={(e) => handleUpdateRelation(selectedRelation.id, { label: e.target.value || undefined })}
                placeholder={isDe ? 'Beschriftung (optional)' : 'Label (optional)'}
                aria-label={isDe ? 'Beschriftung' : 'Label'}
                className="w-40 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={() => handleDeleteRelation(selectedRelation.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                {isDe ? 'Beziehung löschen' : 'Delete relationship'}
              </button>
            </div>
          )}

          {model.entities.length === 0 && (
            <div className="absolute inset-x-0 top-24 z-10 flex flex-col items-center gap-3 px-4 text-center pointer-events-none">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                {isDe ? 'Leeres ER-Modell' : 'Empty ER model'}
              </p>
              <div className="flex flex-wrap justify-center gap-2 pointer-events-auto">
                <button
                  type="button"
                  onClick={() => handleAddEntity()}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                >
                  {isDe ? 'Erste Tabelle anlegen' : 'Create first table'}
                </button>
                {draft && (
                  <button
                    type="button"
                    onClick={() => replaceModel(draft)}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer"
                  >
                    {isDe ? 'Letzten Entwurf wiederherstellen' : 'Restore last draft'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => replaceModel(DEFAULT_ERD_MODEL)}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer"
                >
                  {isDe ? 'Beispiel laden' : 'Load example'}
                </button>
              </div>
            </div>
          )}

          <div ref={scrollerRef} className="flex-1 overflow-auto bg-graph-paper">
          <div
            ref={canvasRef}
            data-testid="erd-canvas"
            className={`relative ${tool === 'table' ? 'cursor-crosshair' : isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
            style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px` }}
            onPointerDown={(e) => {
              const onBackground = isCanvasBackground(e);
              const scroller = scrollerRef.current;
              if (!onBackground || tool === 'table' || e.button !== 0 || !scroller) return;
              panRef.current = { x: e.clientX, y: e.clientY, left: scroller.scrollLeft, top: scroller.scrollTop, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
              setIsPanning(true);
            }}
            onPointerMove={(e) => {
              const pan = panRef.current;
              const scroller = scrollerRef.current;
              if (!pan || !scroller) return;
              const dx = e.clientX - pan.x;
              const dy = e.clientY - pan.y;
              if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
              scroller.scrollLeft = pan.left - dx;
              scroller.scrollTop = pan.top - dy;
            }}
            onPointerUp={(e) => {
              if (!panRef.current) return;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
              setIsPanning(false);
              // keep `moved` until the click that follows the release has been ignored
              window.setTimeout(() => { panRef.current = null; }, 0);
            }}
            onPointerCancel={() => {
              panRef.current = null;
              setIsPanning(false);
            }}
            onClick={(e) => {
              if (panRef.current?.moved) return;
              const onBackground = isCanvasBackground(e);
              if (!onBackground) return;
              if (tool === 'table') {
                handleAddEntity(canvasPoint(e.clientX, e.clientY));
                setTool('select');
              }
              setSelectedRelationId(null);
            }}
          >
            {/* SVG Relationship Lines */}
            <svg
              data-erd-lines
              className="absolute inset-0"
              width={canvasWidth}
              height={canvasHeight}
            >
              {connectors}
              {linkSource && pointer && (
                <line
                  x1={linkSource.x + CARD_WIDTH / 2}
                  y1={linkSource.y + CARD_HEADER_HEIGHT / 2}
                  x2={pointer.x}
                  y2={pointer.y}
                  stroke="#2563eb"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  pointerEvents="none"
                />
              )}
            </svg>

            {/* Draggable Entity Cards */}
            {model.entities.map((entity) => (
              <div
                key={entity.id}
                data-entity-id={entity.id}
                style={{
                  left: `${entity.x}px`,
                  top: `${entity.y}px`,
                  width: `${CARD_WIDTH + 2}px`,
                }}
                className={`group absolute rounded-lg border bg-white dark:bg-slate-900 shadow-md ${
                  linkFromId === entity.id
                    ? 'border-blue-600 ring-2 ring-blue-500/50'
                    : 'border-slate-300 dark:border-slate-700'
                }`}
              >
                {isRelationTool && (
                  <button
                    type="button"
                    onClick={() => handlePickEntity(entity.id)}
                    aria-label={isDe ? `Tabelle ${entity.name} verbinden` : `Connect table ${entity.name}`}
                    className="absolute inset-0 z-20 rounded-lg cursor-crosshair hover:bg-blue-500/10 hover:ring-2 hover:ring-blue-500"
                  />
                )}
                {[-7, CARD_WIDTH - 7].map((left) => (
                  <span
                    key={left}
                    onPointerDown={(e) => handleStartLink(e, entity.id)}
                    title={isDe ? 'Auf eine andere Tabelle ziehen, um eine Beziehung zu erstellen' : 'Drag onto another table to create a relationship'}
                    style={{ left, top: CARD_HEADER_HEIGHT / 2 - 7, touchAction: 'none' }}
                    className="absolute z-10 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-slate-900 bg-blue-600 cursor-crosshair opacity-60 group-hover:opacity-100 hover:scale-125 transition"
                  />
                ))}
                {/* Card Header (Drag Handle) */}
                <div
                  onPointerDown={(e) => handleStartDrag(e, entity)}
                  style={{ height: CARD_HEADER_HEIGHT, touchAction: 'none' }}
                  className="flex items-center justify-between gap-1.5 px-2.5 rounded-t-lg bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 cursor-grab active:cursor-grabbing select-none"
                >
                  <div className="flex items-center gap-1.5 flex-1 min-w-0">
                    <GripVertical className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <Table2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <input
                      type="text"
                      value={entity.name}
                      onPointerDown={(e) => e.stopPropagation()}
                      onChange={(e) => handleRenameEntity(entity.id, e.target.value)}
                      aria-label={isDe ? 'Tabellenname' : 'Table name'}
                      className="w-full min-w-0 bg-transparent text-xs font-bold font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 rounded px-1 py-0.5"
                    />
                  </div>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => handleDeleteEntity(entity.id)}
                    className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70"
                    title={isDe ? 'Tabelle löschen' : 'Delete table'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Columns */}
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {entity.columns.map((col) => (
                    <div
                      key={col.id}
                      style={{ height: CARD_ROW_HEIGHT }}
                      className="flex items-center gap-1 px-2 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateColumn(entity.id, col.id, {
                            primaryKey: !col.primaryKey,
                            notNull: !col.primaryKey ? true : col.notNull,
                            autoIncrement: !col.primaryKey ? col.autoIncrement : false,
                          })
                        }
                        title="PRIMARY KEY"
                        className={`px-1 py-0.5 rounded font-mono text-[9px] font-bold shrink-0 ${
                          col.primaryKey
                            ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300'
                            : 'text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        {col.primaryKey ? (
                          <KeyRound className="w-2.5 h-2.5 inline" />
                        ) : (
                          'PK'
                        )}
                      </button>

                      <input
                        type="text"
                        value={col.name}
                        onChange={(e) =>
                          handleUpdateColumn(entity.id, col.id, { name: e.target.value })
                        }
                        aria-label={isDe ? 'Spaltenname' : 'Column name'}
                        className="w-20 min-w-0 flex-1 bg-transparent font-mono text-[11px] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500 rounded px-1 py-0.5"
                      />

                      <select
                        value={col.type}
                        onChange={(e) =>
                          handleUpdateColumn(entity.id, col.id, { type: e.target.value })
                        }
                        className="w-24 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[10px] rounded px-1 py-0.5 border border-slate-200 dark:border-slate-700"
                      >
                        {COLUMN_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateColumn(entity.id, col.id, {
                            autoIncrement: !col.autoIncrement,
                          })
                        }
                        disabled={!col.primaryKey}
                        title="AUTO_INCREMENT"
                        className={`px-1 py-0.5 rounded font-mono text-[9px] font-semibold shrink-0 disabled:opacity-30 ${
                          col.autoIncrement
                            ? 'bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300'
                            : 'text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        AI
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateColumn(entity.id, col.id, { notNull: !col.notNull })
                        }
                        title="NOT NULL"
                        className={`px-1 py-0.5 rounded font-mono text-[9px] font-semibold shrink-0 ${
                          col.notNull
                            ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                            : 'text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        NN
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleUpdateColumn(entity.id, col.id, { unique: !col.unique })
                        }
                        title="UNIQUE"
                        className={`px-1 py-0.5 rounded font-mono text-[9px] font-semibold shrink-0 ${
                          col.unique
                            ? 'bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300'
                            : 'text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                        }`}
                      >
                        UQ
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteColumn(entity.id, col.id)}
                        className="p-0.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                        title={isDe ? 'Spalte entfernen' : 'Remove column'}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {(foreignKeyRows.get(entity.id) ?? []).map((fk) => (
                    <div
                      key={fk.relationId}
                      onFocus={() => setSelectedRelationId(fk.relationId)}
                      style={{ height: CARD_ROW_HEIGHT }}
                      title={isDe ? 'Fremdschlüssel aus einer Beziehung' : 'Foreign key created by a relationship'}
                      className="flex items-center gap-2 px-2 text-[11px] bg-emerald-50/70 dark:bg-emerald-950/30"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedRelationId(fk.relationId)}
                        title={isDe ? 'Beziehung auswählen' : 'Select relationship'}
                        className="px-1 py-0.5 rounded font-mono text-[9px] font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 cursor-pointer"
                      >
                        FK
                      </button>
                      <CommitInput
                        value={fk.name}
                        onCommit={(name) => handleUpdateRelation(fk.relationId, { fkName: name || undefined })}
                        aria-label={isDe ? 'Name des Fremdschlüssels' : 'Foreign key name'}
                        className="flex-1 min-w-0 bg-transparent font-mono rounded px-1 py-0.5 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">{fk.type}</span>
                    </div>
                  ))}
                </div>

                {/* Card Footer */}
                <div
                  style={{ height: CARD_FOOTER_HEIGHT }}
                  className="flex items-center px-2 rounded-b-lg bg-slate-50 dark:bg-slate-950/40 border-t border-slate-100 dark:border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => handleAddColumn(entity.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Plus className="w-3 h-3" />
                    {isDe ? 'Spalte hinzufügen' : 'Add column'}
                  </button>
                </div>
              </div>
            ))}

            {/* Visual N:M Junction Table Cards */}
            {junctionCards.map((junction) => (
              <div
                key={`junction_${junction.relationId}`}
                style={{
                  left: `${junction.x}px`,
                  top: `${junction.y}px`,
                  width: `${JUNCTION_CARD_WIDTH}px`,
                }}
                className="absolute rounded-lg border-2 border-violet-400/80 dark:border-violet-500/70 bg-violet-50/95 dark:bg-violet-950/90 shadow-md overflow-hidden"
              >
                <div
                  style={{ height: JUNCTION_HEADER_HEIGHT }}
                  className="px-2.5 py-1.5 overflow-hidden bg-violet-100/90 dark:bg-violet-900/60 border-b border-violet-200 dark:border-violet-800"
                >
                  <div className="flex items-center justify-between gap-1.5 mb-0.5">
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase tracking-wide bg-violet-600 text-white">
                      {isDe ? 'N:M Zwischentabelle' : 'N:M Junction Table'}
                    </span>
                    {junction.label && (
                      <span className="text-[10px] font-medium text-violet-700 dark:text-violet-300 truncate">
                        {junction.label}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Table2 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                    <span className="text-xs font-bold font-mono text-violet-950 dark:text-violet-100 truncate">
                      {junction.tableName}
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-violet-200/70 dark:divide-violet-800/60">
                  {[junction.col1Name, junction.col2Name].map((colName, idx) => (
                    <div
                      key={`${junction.relationId}_col_${idx}`}
                      style={{ height: JUNCTION_ROW_HEIGHT }}
                      className="flex items-center justify-between gap-2 px-2.5 text-[11px]"
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="px-1 py-0.5 rounded font-mono text-[9px] font-bold bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 shrink-0">
                          PK / FK
                        </span>
                        <CommitInput
                          value={colName}
                          onCommit={(name) =>
                            handleUpdateRelation(junction.relationId, {
                              [idx === 0 ? 'fkName' : 'fkName2']: name || undefined,
                            })
                          }
                          aria-label={isDe ? 'Name des Fremdschlüssels' : 'Foreign key name'}
                          className="flex-1 min-w-0 bg-transparent font-mono text-slate-800 dark:text-slate-100 rounded px-1 focus:outline-none focus:ring-1 focus:ring-violet-500"
                        />
                      </div>
                      <span className="font-mono text-[10px] text-violet-700 dark:text-violet-300 shrink-0">
                        INT
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          </div>
        </div>

        {/* Right / Bottom Live SQL & Relations Panel */}
        <aside className="w-full lg:w-[390px] xl:w-[430px] h-72 lg:h-full flex flex-col border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
          {/* Live SQL Header */}
          <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {isDe ? 'Live-SQL-Vorschau' : 'Live SQL Preview'}
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
              MySQL
            </span>
          </div>

          {/* SQL Output */}
          <pre className="flex-1 p-3.5 overflow-auto font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 bg-slate-50/40 dark:bg-slate-950/60 whitespace-pre-wrap">
            {generatedSql}
          </pre>

          {/* Action Footer */}
          <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
            <div className="flex items-center gap-2">
              <label
                htmlFor="erd-db-name"
                className="text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0"
              >
                {isDe ? 'DB-Name:' : 'DB Name:'}
              </label>
              <input
                id="erd-db-name"
                type="text"
                value={dbName}
                onChange={(e) => setDbName(e.target.value)}
                placeholder={defaultDbName}
                aria-label={isDe ? 'Datenbankname' : 'Database name'}
                className="flex-1 min-w-0 px-2.5 py-1 text-xs font-mono rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <button
              type="button"
              onClick={() =>
                onCreateDatabase(generatedSql, dbName.trim() || defaultDbName)
              }
              disabled={model.entities.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white shadow-sm transition-colors"
            >
              <Database className="w-4 h-4" />
              {isDe
                ? 'Datenbank jetzt im Editor erstellen'
                : 'Create database in editor'}
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleSaveModel}
                disabled={model.entities.length === 0}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 disabled:opacity-40 transition-colors"
              >
                {modelSaved ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    {isDe ? 'Modell gespeichert!' : 'Model saved!'}
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    {isDe ? 'Modell speichern' : 'Save Model'}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleCopySql}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    {isDe ? 'Kopiert!' : 'Copied!'}
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {isDe ? '.sql kopieren' : 'Copy .sql'}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {isDe ? 'Modell (.json)' : 'Save (.json)'}
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
