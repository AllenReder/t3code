import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useOrderWhileOpen } from "~/hooks/useOrderWhileOpen";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { cn } from "~/lib/utils";
import { PROJECT_ICON_COLORS } from "~/projectIconColors";
import type { SidebarProfileDraft } from "~/sidebarProfiles";
import { pickableProjectMembers, profileProjectKey } from "~/sidebarProjectGrouping";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";

export function SidebarProfileEditor(props: {
  initial: SidebarProfileDraft;
  onSave: (profile: SidebarProfileDraft) => void;
  onDelete: (key: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [name, setName] = useState(props.initial.name);
  const [color, setColor] = useState(props.initial.color);
  const [keys, setKeys] = useState(() => new Set(props.initial.projectKeys));
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState(false);
  const groups = useSidebarProjectGroups();
  const projects = pickableProjectGroups(groups).flatMap((group) =>
    pickableProjectMembers(group).map((project) => ({
      key: profileProjectKey(project),
      label: group.isScratch ? group.displayName : project.title,
      environment: project.environmentLabel ?? project.environmentId,
      path: project.workspaceRoot,
    })),
  );
  const ordered = useOrderWhileOpen(projects, (project) => project.key, true);
  const available = new Set(projects.map((project) => project.key));
  const missing = [...keys].filter((key) => !available.has(key));
  const needle = query.trim().toLowerCase();
  const matches = ordered.filter(({ label, environment, path }) =>
    [label, environment, path].some((text) => text.toLowerCase().includes(needle)),
  );
  const toggle = (key: string) => {
    const next = new Set(keys);
    if (!next.delete(key)) next.add(key);
    setKeys(next);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-md">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (deleting && props.initial.key) props.onDelete(props.initial.key);
            else if (name.trim())
              props.onSave({ ...props.initial, name: name.trim(), color, projectKeys: [...keys] });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {deleting
                ? gt`Delete profile “${{ name: props.initial.name }}”?`
                : !props.initial.key
                  ? gt`New sidebar profile`
                  : gt`Edit sidebar profile`}
            </DialogTitle>
            <DialogDescription>
              {deleting
                ? gt`Your projects and threads will stay where they are.`
                : gt`This project selection is saved only on this device.`}
            </DialogDescription>
          </DialogHeader>
          {!deleting && (
            <DialogPanel>
              <Input
                autoFocus
                aria-label={gt`Profile name`}
                placeholder={gt`Profile name`}
                maxLength={48}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <div
                className="grid grid-cols-9 justify-items-center gap-y-1"
                role="group"
                aria-label={gt`Icon color`}
              >
                {PROJECT_ICON_COLORS.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    aria-label={m(option.label)}
                    aria-pressed={option.value === color}
                    onClick={() => setColor(option.value)}
                    className="grid size-6 cursor-pointer place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span
                      className={cn(
                        "size-3.5 rounded-full",
                        option.swatchClassName,
                        color === option.value &&
                          "ring-2 ring-foreground/80 ring-offset-2 ring-offset-popover",
                      )}
                    />
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                  <T>Projects</T>
                  <span className="tabular-nums">{keys.size}</span>
                </div>
                <Input
                  type="search"
                  size="sm"
                  aria-label={gt`Search projects`}
                  placeholder={gt`Search projects`}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault();
                  }}
                />
                <div
                  className="max-h-[35svh] overflow-y-auto overscroll-contain"
                  role="group"
                  aria-label={gt`Projects`}
                >
                  {matches.map(({ key, label, environment, path }) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent"
                    >
                      <Checkbox checked={keys.has(key)} onCheckedChange={() => toggle(key)} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm" dir="auto">
                            {label}
                          </span>
                          <span
                            className="max-w-1/2 truncate text-xs text-muted-foreground"
                            dir="auto"
                          >
                            {environment}
                          </span>
                        </span>
                        <span className="wrap-anywhere text-xs text-muted-foreground" dir="ltr">
                          {path}
                        </span>
                      </span>
                    </label>
                  ))}
                  {matches.length === 0 && (
                    <p className="py-3 text-center text-xs text-muted-foreground">{gt`No projects found`}</p>
                  )}
                </div>
                {missing.length > 0 && (
                  <Button
                    size="xs"
                    variant="outline"
                    type="button"
                    onClick={() => setKeys(new Set([...keys].filter((key) => available.has(key))))}
                  >
                    {gt`Remove unavailable projects`} ({missing.length})
                  </Button>
                )}
              </div>
            </DialogPanel>
          )}
          <DialogFooter>
            {props.initial.key && !deleting && (
              <Button
                type="button"
                className="sm:mr-auto"
                variant="ghost-destructive"
                onClick={() => setDeleting(true)}
              >
                <T>Delete</T>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => (deleting ? setDeleting(false) : props.onClose())}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              disabled={!deleting && !name.trim()}
              variant={deleting ? "destructive" : "default"}
            >
              {deleting ? gt`Delete` : !props.initial.key ? gt`Create` : gt`Save`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
