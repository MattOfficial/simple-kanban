"use client";

import React, { useRef, useState } from "react";
import {
  CheckSquare,
  Copy,
  Edit3,
  FolderKanban,
  LayoutTemplate,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  createCategoryAction,
  createTemplateAction,
  deleteTemplateAction,
  updateTemplateAction,
} from "@/app/actions/board-actions";
import { useToast } from "@/components/ui/toast";
import { getContrastTextColor } from "@/lib/member-colors";
import type {
  CardTemplate,
  Category,
  CopyFieldType,
  Label,
  TemplateChecklistDef,
  TemplateCopyFieldDef,
} from "@/types/database";

interface TemplatesModalProps {
  groupId: string;
  boardId: string;
  boardName: string;
  templates: CardTemplate[];
  categories: Category[];
  labels: Label[];
  onClose: () => void;
  onUseTemplate: (templateId: string) => void;
  onTemplateCreated: (tpl: CardTemplate) => void;
  onTemplateUpdated: (tpl: CardTemplate) => void;
  onTemplateDeleted: (templateId: string) => void;
  onCategoryCreated: (cat: Category) => void;
}

const TEMPLATE_PRESETS: Array<{
  id: string;
  label: string;
  name: string;
  description: string;
  fields: TemplateCopyFieldDef[];
  checklists: TemplateChecklistDef[];
}> = [
  {
    id: "ig_reel",
    label: "Instagram Reel",
    name: "Instagram Reel",
    description: "9:16 vertical Reel production brief & publish assets.",
    fields: [
      { field_key: "hook", label: "On-Screen Hook", field_type: "short_text", char_limit: 90 },
      { field_key: "caption", label: "IG Caption", field_type: "multiline", char_limit: 2200 },
      { field_key: "hashtags", label: "Hashtags", field_type: "hashtags", char_limit: null },
    ],
    checklists: [
      {
        title: "Reel Production",
        items: ["Export 9:16 video", "Verify audio & captions", "Copy caption + hashtags to IG"],
      },
    ],
  },
  {
    id: "yt_video",
    label: "YouTube Video",
    name: "YouTube Long-Form Video",
    description: "Full YouTube episode template with SEO copy fields & QA checklist.",
    fields: [
      { field_key: "yt_title", label: "Video Title", field_type: "short_text", char_limit: 100 },
      { field_key: "yt_description", label: "Description", field_type: "multiline", char_limit: 5000 },
      { field_key: "yt_tags", label: "Video Tags", field_type: "tags_csv", char_limit: 500 },
    ],
    checklists: [
      {
        title: "YouTube Publish QA",
        items: ["Thumbnail A/B tested", "End screen & cards added", "Pinned comment ready"],
      },
    ],
  },
];

function slugifyFieldKey(label: string) {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "") || "field"
  );
}

export function TemplatesModal({
  groupId,
  boardId,
  boardName,
  templates,
  categories,
  labels,
  onClose,
  onUseTemplate,
  onTemplateCreated,
  onTemplateUpdated,
  onTemplateDeleted,
  onCategoryCreated,
}: TemplatesModalProps) {
  const { showToast } = useToast();
  const lockRef = useRef(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [copyFields, setCopyFields] = useState<TemplateCopyFieldDef[]>([
    { field_key: "title", label: "Title", field_type: "short_text", char_limit: 100 },
    { field_key: "caption", label: "Caption", field_type: "multiline", char_limit: 2200 },
    { field_key: "hashtags", label: "Hashtags", field_type: "hashtags", char_limit: null },
  ]);
  const [checklistTitle, setChecklistTitle] = useState("Production Checklist");
  const [checklistItemsRaw, setChecklistItemsRaw] = useState("");

  // Quick inline category creator
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState("#10b981");
  const [creatingCat, setCreatingCat] = useState(false);

  // Copy field row adder
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const [newFieldType, setNewFieldType] = useState<CopyFieldType>("multiline");
  const [newFieldLimit, setNewFieldLimit] = useState("");
  const [newFieldDefault, setNewFieldDefault] = useState("");

  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  function resetForm() {
    setEditingId(null);
    setName("");
    setDescription("");
    setSelectedCategoryIds([]);
    setSelectedLabelIds([]);
    setCopyFields([
      { field_key: "title", label: "Title", field_type: "short_text", char_limit: 100 },
      { field_key: "caption", label: "Caption", field_type: "multiline", char_limit: 2200 },
    ]);
    setChecklistTitle("Production Checklist");
    setChecklistItemsRaw("");
  }

  function loadTemplateIntoEditor(tpl: CardTemplate) {
    setEditingId(tpl.id);
    setName(tpl.name);
    setDescription(tpl.default_description ?? "");
    setSelectedCategoryIds(tpl.default_category_ids ?? []);
    setSelectedLabelIds(tpl.default_label_ids ?? []);
    setCopyFields(tpl.default_copy_fields ?? []);
    if (tpl.default_checklists && tpl.default_checklists.length > 0) {
      setChecklistTitle(tpl.default_checklists[0].title);
      setChecklistItemsRaw(tpl.default_checklists[0].items.join("\n"));
    } else {
      setChecklistTitle("Production Checklist");
      setChecklistItemsRaw("");
    }
  }

  function applyPreset(presetId: string) {
    const preset = TEMPLATE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setEditingId(null);
    setName(preset.name);
    setDescription(preset.description);
    setCopyFields(preset.fields.map((f) => ({ ...f })));
    if (preset.checklists.length > 0) {
      setChecklistTitle(preset.checklists[0].title);
      setChecklistItemsRaw(preset.checklists[0].items.join("\n"));
    }
  }

  async function handleAddCategory(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed || creatingCat) return;
    setCreatingCat(true);
    try {
      const cat = await createCategoryAction(groupId, trimmed, newCatColor);
      onCategoryCreated(cat);
      setSelectedCategoryIds((prev) => [...new Set([...prev, cat.id])]);
      setNewCatName("");
      showToast(`Created category "${cat.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create category", "error");
    } finally {
      setCreatingCat(false);
    }
  }

  function handleAddCopyFieldRow() {
    const trimmed = newFieldLabel.trim();
    if (!trimmed) return;
    const baseKey = slugifyFieldKey(trimmed);
    const key = copyFields.some((f) => f.field_key === baseKey)
      ? `${baseKey}_${copyFields.length + 1}`
      : baseKey;
    const parsedLimit = Number(newFieldLimit);
    setCopyFields((prev) => [
      ...prev,
      {
        field_key: key,
        label: trimmed,
        field_type: newFieldType,
        char_limit: Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : null,
        default_value: newFieldDefault.trim() || undefined,
      },
    ]);
    setNewFieldLabel("");
    setNewFieldLimit("");
    setNewFieldDefault("");
  }

  async function handleSaveTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (lockRef.current || !name.trim()) return;
    lockRef.current = true;
    setSaving(true);

    const parsedChecklistItems = checklistItemsRaw
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);

    const defaultChecklists: TemplateChecklistDef[] =
      parsedChecklistItems.length > 0
        ? [{ title: checklistTitle.trim() || "Production Checklist", items: parsedChecklistItems }]
        : [];

    try {
      if (editingId) {
        const updated = await updateTemplateAction(groupId, editingId, {
          name: name.trim(),
          defaultDescription: description,
          defaultCategoryIds: selectedCategoryIds,
          defaultLabelIds: selectedLabelIds,
          defaultCopyFields: copyFields,
          defaultChecklists,
        });
        onTemplateUpdated(updated);
        showToast(`Updated template "${updated.name}"`);
        resetForm();
      } else {
        const created = await createTemplateAction(groupId, {
          boardId,
          name: name.trim(),
          defaultDescription: description,
          defaultCategoryIds: selectedCategoryIds,
          defaultLabelIds: selectedLabelIds,
          defaultCopyFields: copyFields,
          defaultChecklists,
        });
        onTemplateCreated(created);
        showToast(`Created template "${created.name}"`);
        resetForm();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save template", "error");
    } finally {
      lockRef.current = false;
      setSaving(false);
    }
  }

  async function handleDeleteTemplate(tpl: CardTemplate) {
    if (deletingId) return;
    setDeletingId(tpl.id);
    try {
      await deleteTemplateAction(groupId, tpl.id);
      onTemplateDeleted(tpl.id);
      if (editingId === tpl.id) resetForm();
      showToast(`Deleted template "${tpl.name}"`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to delete template", "error");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        className="nb-panel w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b-2 border-[var(--border)] bg-[var(--surface-2)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-8 w-8 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--primary)] text-[var(--primary-fg)] shadow-[var(--shadow-sm)] flex items-center justify-center shrink-0">
              <LayoutTemplate className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-extrabold truncate">
                Card Templates · {boardName}
              </h2>
              <p className="text-[11px] font-medium text-[var(--muted)] truncate">
                Create reusable card blueprints with categories, copy fields &amp; checklists, or launch tickets from them.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="nb-btn-sm p-1.5 bg-[var(--surface)] text-[var(--fg)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Existing templates list */}
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Saved Templates ({templates.length})
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-extrabold text-[var(--primary)] hover:underline"
                >
                  + New Template
                </button>
              )}
            </div>

            {templates.length === 0 ? (
              <div className="rounded-[var(--radius-base)] border-2 border-dashed border-[var(--border)] bg-[var(--surface-2)]/60 p-6 text-center space-y-2">
                <LayoutTemplate className="h-7 w-7 mx-auto text-[var(--muted)] opacity-70" />
                <div className="font-display text-xs font-extrabold">
                  No templates on this board yet
                </div>
                <p className="text-[11px] font-medium text-[var(--muted)]">
                  Create one on the right or open any card and click &ldquo;Save as Template&rdquo;.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {templates.map((tpl) => {
                  const tplCategories = categories.filter((c) =>
                    tpl.default_category_ids?.includes(c.id)
                  );
                  const tplLabels = labels.filter((l) =>
                    tpl.default_label_ids?.includes(l.id)
                  );

                  return (
                    <div
                      key={tpl.id}
                      className={`nb-card-sm p-3 space-y-2.5 transition-colors ${
                        editingId === tpl.id
                          ? "bg-[var(--primary-soft)]"
                          : "bg-[var(--surface)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-display text-sm font-extrabold truncate">
                            {tpl.name}
                          </div>
                          {tpl.default_description && (
                            <p className="text-[11px] font-medium text-[var(--muted)] line-clamp-2 mt-0.5">
                              {tpl.default_description}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => loadTemplateIntoEditor(tpl)}
                            className="p-1.5 rounded-[4px] border border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--fg)]"
                            title="Edit template"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === tpl.id}
                            onClick={() => handleDeleteTemplate(tpl)}
                            className="p-1.5 rounded-[4px] border border-transparent hover:border-[var(--border)] hover:bg-[var(--surface-2)] text-[var(--muted)] hover:text-[var(--danger)] disabled:opacity-50"
                            title="Delete template"
                          >
                            {deletingId === tpl.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {(tplCategories.length > 0 || tplLabels.length > 0) && (
                        <div className="flex flex-wrap gap-1">
                          {tplCategories.map((cat) => (
                            <span
                              key={cat.id}
                              className="inline-flex items-center gap-1 rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--fg)]"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${cat.color} 24%, var(--surface))`,
                              }}
                            >
                              <FolderKanban className="h-2.5 w-2.5" />
                              {cat.name}
                            </span>
                          ))}
                          {tplLabels.map((lb) => (
                            <span
                              key={lb.id}
                              className="rounded-[4px] border border-[var(--border)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--fg)]"
                              style={{
                                backgroundColor: `color-mix(in srgb, ${lb.color} 24%, var(--surface))`,
                              }}
                            >
                              {lb.name}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-2 border-t-2 border-[var(--border-subtle)]">
                        <div className="flex items-center gap-3 font-mono text-[11px] font-bold text-[var(--muted)]">
                          <span className="inline-flex items-center gap-1">
                            <Copy className="h-3 w-3" />
                            {tpl.default_copy_fields?.length ?? 0} fields
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <CheckSquare className="h-3 w-3" />
                            {tpl.default_checklists?.reduce((n, cl) => n + cl.items.length, 0) ?? 0}{" "}
                            items
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onUseTemplate(tpl.id)}
                          className="nb-btn-sm inline-flex items-center gap-1 bg-[var(--primary)] px-2.5 py-1 text-xs text-[var(--primary-fg)]"
                        >
                          <Plus className="h-3 w-3" />
                          Create Card
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Create or Edit template form */}
          <form
            onSubmit={handleSaveTemplate}
            className="lg:col-span-7 nb-well p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 border-[var(--border)]">
              <h3 className="font-display text-sm font-extrabold">
                {editingId ? "Edit Template Card" : "Create New Template Card"}
              </h3>
              {!editingId && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-[var(--muted)] inline-flex items-center gap-1">
                    <Sparkles className="h-3 w-3" /> Presets:
                  </span>
                  {TEMPLATE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className="nb-btn-sm bg-[var(--surface)] px-2 py-1 text-[11px]"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="block text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Template Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., YouTube Video, Instagram Carousel, Sponsored Post"
                className="nb-input w-full px-3 py-2 text-sm"
              />
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="block text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Default Description / Brief Notes
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional default notes copied into every card created from this template"
                className="nb-input w-full px-3 py-2"
              />
            </div>

            {/* Categories selector + quick inline create */}
            <div className="space-y-2 text-xs">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Default Categories
              </div>
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => {
                  const selected = selectedCategoryIds.includes(cat.id);
                  const activeInk = getContrastTextColor(cat.color);
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() =>
                        setSelectedCategoryIds((prev) =>
                          prev.includes(cat.id)
                            ? prev.filter((id) => id !== cat.id)
                            : [...prev, cat.id]
                        )
                      }
                      className={`inline-flex items-center gap-1.5 rounded-[var(--radius-base)] px-2.5 py-1 text-xs border-2 border-[var(--border)] transition font-bold ${
                        selected
                          ? "shadow-[var(--shadow-sm)]"
                          : "opacity-80 hover:opacity-100 text-[var(--fg)]"
                      }`}
                      style={
                        selected
                          ? { backgroundColor: cat.color, color: activeInk }
                          : {
                              backgroundColor: `color-mix(in srgb, ${cat.color} 18%, var(--surface))`,
                            }
                      }
                    >
                      <span
                        className="h-2 w-2 rounded-[2px] border border-black"
                        style={{ backgroundColor: selected ? activeInk : cat.color }}
                      />
                      {cat.name}
                    </button>
                  );
                })}
                {categories.length === 0 && (
                  <span className="text-[11px] text-[var(--muted)]">
                    No categories yet — add one below.
                  </span>
                )}
              </div>
              <div className="flex gap-1.5 pt-1">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddCategory(e);
                    }
                  }}
                  placeholder="+ Quick new category..."
                  className="nb-input flex-1 px-2.5 py-1.5 text-xs"
                />
                <input
                  type="color"
                  value={newCatColor}
                  onChange={(e) => setNewCatColor(e.target.value)}
                  className="nb-input h-8 w-10 p-0.5 cursor-pointer"
                />
                <button
                  type="button"
                  disabled={creatingCat || !newCatName.trim()}
                  onClick={handleAddCategory}
                  className="nb-btn-sm bg-[var(--surface)] px-2.5 py-1 text-xs disabled:opacity-50"
                >
                  {creatingCat ? "Adding..." : "Add Category"}
                </button>
              </div>
            </div>

            {labels.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                  Default Labels
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {labels.map((lb) => {
                    const selected = selectedLabelIds.includes(lb.id);
                    const activeInk = getContrastTextColor(lb.color);
                    return (
                      <button
                        key={lb.id}
                        type="button"
                        onClick={() =>
                          setSelectedLabelIds((prev) =>
                            prev.includes(lb.id)
                              ? prev.filter((id) => id !== lb.id)
                              : [...prev, lb.id]
                          )
                        }
                        className={`rounded-[var(--radius-base)] px-2.5 py-1 text-xs border-2 border-[var(--border)] font-bold ${
                          selected
                            ? "shadow-[var(--shadow-sm)]"
                            : "opacity-80 text-[var(--fg)]"
                        }`}
                        style={
                          selected
                            ? { backgroundColor: lb.color, color: activeInk }
                            : {
                                backgroundColor: `color-mix(in srgb, ${lb.color} 18%, var(--surface))`,
                              }
                        }
                      >
                        {lb.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Structured Copy Fields Builder */}
            <div className="space-y-2 text-xs">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Default 1-Click Copy Fields ({copyFields.length})
              </div>
              {copyFields.length > 0 && (
                <div className="space-y-1.5">
                  {copyFields.map((cf, idx) => (
                    <div
                      key={`${cf.field_key}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-[var(--radius-base)] border-2 border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <span className="font-bold">{cf.label}</span>
                        <span className="ml-2 font-mono text-[10px] text-[var(--muted)]">
                          {cf.field_type}
                          {cf.char_limit ? ` · max ${cf.char_limit}` : ""}
                          {cf.default_value ? ` · "${cf.default_value.slice(0, 30)}"` : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCopyFields((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-[var(--muted)] hover:text-[var(--danger)] p-1"
                        title="Remove field"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 pt-1">
                <input
                  type="text"
                  value={newFieldLabel}
                  onChange={(e) => setNewFieldLabel(e.target.value)}
                  placeholder="Field label (e.g., Thumbnail Text)"
                  className="nb-input sm:col-span-5 px-2.5 py-1.5"
                />
                <select
                  value={newFieldType}
                  onChange={(e) => setNewFieldType(e.target.value as CopyFieldType)}
                  className="nb-input sm:col-span-3 px-2 py-1.5 font-semibold"
                >
                  <option value="short_text">short_text</option>
                  <option value="multiline">multiline</option>
                  <option value="hashtags">hashtags</option>
                  <option value="tags_csv">tags_csv</option>
                </select>
                <input
                  type="number"
                  min={1}
                  value={newFieldLimit}
                  onChange={(e) => setNewFieldLimit(e.target.value)}
                  placeholder="Max chars"
                  className="nb-input sm:col-span-2 px-2 py-1.5"
                />
                <button
                  type="button"
                  onClick={handleAddCopyFieldRow}
                  disabled={!newFieldLabel.trim()}
                  className="nb-btn-sm sm:col-span-2 bg-[var(--surface)] px-2.5 py-1.5 disabled:opacity-50"
                >
                  + Field
                </button>
              </div>
              <input
                type="text"
                value={newFieldDefault}
                onChange={(e) => setNewFieldDefault(e.target.value)}
                placeholder="Optional boilerplate text for this field (leave empty if AI fills it per ticket)"
                className="nb-input w-full px-2.5 py-1.5 text-[11px]"
              />
            </div>

            {/* Checklist Builder */}
            <div className="space-y-1.5 text-xs">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[var(--muted)]">
                Default Checklist (one step per line)
              </div>
              <input
                type="text"
                value={checklistTitle}
                onChange={(e) => setChecklistTitle(e.target.value)}
                placeholder="Checklist title"
                className="nb-input w-full px-2.5 py-1.5"
              />
              <textarea
                rows={3}
                value={checklistItemsRaw}
                onChange={(e) => setChecklistItemsRaw(e.target.value)}
                placeholder={"Record A-roll\nEdit captions\nPublish thumbnail"}
                className="nb-input w-full px-3 py-2"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t-2 border-[var(--border)]">
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="nb-btn-sm bg-[var(--surface)] px-3.5 py-2 text-xs"
                >
                  Cancel Edit
                </button>
              )}
              <button
                type="submit"
                disabled={saving || !name.trim()}
                className="nb-btn-sm inline-flex items-center gap-1.5 bg-[var(--primary)] px-4 py-2 text-xs text-[var(--primary-fg)] disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {saving
                  ? "Saving..."
                  : editingId
                    ? "Save Template Changes"
                    : "Create Template Card"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
