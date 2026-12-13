import type { Ref } from "react";
import { shortcutLabel } from "../CommandCenter";
import { Button, MenuItem, Select, Tooltip } from "@mui/material";
import FactCheckOutlined from "@mui/icons-material/FactCheckOutlined";
import AutoFixHighOutlined from "@mui/icons-material/AutoFixHighOutlined";
import Search from "@mui/icons-material/Search";
import Redo from "@mui/icons-material/Redo";
import Undo from "@mui/icons-material/Undo";
import type { FilterCounts, StickerFilter, StickerSort } from "./types";
const filters = [
  ["all", "All stickers"],
  ["draft", "Incomplete"],
  ["modified", "Edited"],
  ["ready", "Ready"],
  ["synced", "Synced"],
  ["oversized", "Too large"],
  ["failed", "Failed"],
] as const;
const sorts = [
  ["index", "Pack order"],
  ["emoji", "Emoji"],
  ["size", "Largest first"],
] as const;
export function StickerToolbar({
  onReview,
  fillCount,
  onAutoFill,
  filter,
  setFilter,
  sort,
  setSort,
  query,
  setQuery,
  filterCounts,
  count,
  onAll,
  search,
  onSearchResult,
  onUndo,
  onRedo,
  allSelected,
}: {
  onReview: () => void;
  fillCount: number;
  onAutoFill: () => void;
  filter: StickerFilter;
  setFilter: (filter: StickerFilter) => void;
  sort: StickerSort;
  setSort: (sort: StickerSort) => void;
  query: string;
  setQuery: (value: string) => void;
  filterCounts: FilterCounts;
  count: number;
  onAll: () => void;
  search: Ref<HTMLInputElement>;
  onSearchResult: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  allSelected: boolean;
}) {
  return (
    <div className="tools">
      <Select
        variant="standard"
        disableUnderline
        inputProps={{ "aria-label": "Filter stickers" }}
        className="filter"
        value={filter}
        onChange={(e) => {
          const option = filters.find(([value]) => value === e.target.value);
          if (option) setFilter(option[0]);
        }}
      >
        {filters.map(([value, label]) => (
          <MenuItem key={value} value={value}>
            {label} ({filterCounts[value]})
          </MenuItem>
        ))}
      </Select>
      <Select
        variant="standard"
        disableUnderline
        inputProps={{ "aria-label": "Sort stickers" }}
        className="sort"
        value={sort}
        onChange={(e) => {
          const option = sorts.find(([value]) => value === e.target.value);
          if (option) setSort(option[0]);
        }}
      >
        {sorts.map(([value, label]) => (
          <MenuItem key={value} value={value}>
            {label}
          </MenuItem>
        ))}
      </Select>
      <Button
        className="select-all"
        color="inherit"
        disabled={!count}
        onClick={onAll}
      >
        {allSelected ? "Deselect all" : "Select all"}
      </Button>
      <Tooltip
        classes={{ popper: "workspace-hint" }}
        title={"Undo last edit  " + shortcutLabel("z")}
      >
        <span>
          <button
            className="icon-tool"
            aria-label="Undo"
            aria-keyshortcuts="Meta+Z Control+Z"
            disabled={!onUndo}
            onClick={onUndo}
          >
            <Undo />
          </button>
        </span>
      </Tooltip>
      <Tooltip
        classes={{ popper: "workspace-hint" }}
        title={"Redo last edit  " + shortcutLabel("shift+z")}
      >
        <span>
          <button
            className="icon-tool"
            aria-label="Redo"
            aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z"
            disabled={!onRedo}
            onClick={onRedo}
          >
            <Redo />
          </button>
        </span>
      </Tooltip>
      <Tooltip title="Review emoji" describeChild>
        <button
          className="emoji-action"
          aria-label="Review emoji"
          onClick={onReview}
        >
          <FactCheckOutlined />
          <span>Review emoji</span>
        </button>
      </Tooltip>
      {fillCount > 0 && (
        <Tooltip title={`Auto-fill emoji (${fillCount})`} describeChild>
          <button
            className="emoji-action"
            aria-label={`Auto-fill emoji (${fillCount})`}
            onClick={onAutoFill}
          >
            <AutoFixHighOutlined />
            <span>Auto-fill emoji ({fillCount})</span>
          </button>
        </Tooltip>
      )}
      <label className="search">
        <Search fontSize="small" />
        <input
          ref={search}
          aria-label="Search stickers"
          title={"Find a file or emoji  " + shortcutLabel("f")}
          type="search"
          placeholder="Find a file or emoji"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              onSearchResult();
            } else if (event.key === "Escape") {
              event.preventDefault();
              if (query) setQuery("");
              else
                document
                  .querySelector<HTMLButtonElement>('.still[tabindex="0"]')
                  ?.focus();
            }
          }}
        />
      </label>
    </div>
  );
}
