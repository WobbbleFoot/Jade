import { Copy, Pencil, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Alert,
  Button,
  ContextMenu,
  Dialog,
  DialogClose,
  FormRow,
  FormSection,
  InfoHover,
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  Popover,
  PopoverClose,
  Sheet,
  Submenu,
  TextField,
  Toggle,
  ToastViewport,
  createToaster,
} from "../../design/primitives";
import { type GallerySection, Variant } from "./layout";

/** Keeps a trigger at its natural width (a section stacks its children full-width). */
function Inline({ children }: { children: ReactNode }) {
  return <div className="flex">{children}</div>;
}

function MenuContent() {
  return (
    <>
      <MenuGroup label="Edit">
        <MenuItem icon={<Pencil />} shortcut="Mod+E">
          Rename
        </MenuItem>
        <MenuItem icon={<Copy />} shortcut="Mod+D">
          Duplicate
        </MenuItem>
        <MenuItem disabled>Unavailable</MenuItem>
      </MenuGroup>
      <MenuSeparator />
      <MenuCheckboxItem defaultChecked>Show due counts</MenuCheckboxItem>
      <MenuRadioGroup label="Sort" defaultValue="name">
        <MenuRadioItem value="name">By name</MenuRadioItem>
        <MenuRadioItem value="due">By due</MenuRadioItem>
      </MenuRadioGroup>
      <MenuSeparator />
      <Submenu label="Export">
        <MenuItem>Deck package</MenuItem>
        <MenuItem>Plain text</MenuItem>
      </Submenu>
      <MenuItem icon={<Trash2 />} destructive>
        Delete
      </MenuItem>
    </>
  );
}

function DialogDemo({ open }: { open: boolean }) {
  return (
    <Dialog
      defaultOpen={open}
      trigger={<Button variant="secondary">Open dialog</Button>}
      title="Rename Deck"
      description="The new name appears in the sidebar and on every card."
      footer={
        <>
          <DialogClose>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button>Rename</Button>
        </>
      }
    >
      <TextField aria-label="Deck name" defaultValue="Spanish" />
    </Dialog>
  );
}

function SheetDemo({ open }: { open: boolean }) {
  return (
    <Sheet
      defaultOpen={open}
      platform="mac"
      trigger={<Button variant="secondary">Open sheet</Button>}
      title="Deck Options"
      description="Settings for the Spanish preset."
      footer={
        <DialogClose>
          <Button>Done</Button>
        </DialogClose>
      }
    />
  );
}

function AlertDemo({ open }: { open: boolean }) {
  return (
    <Alert
      defaultOpen={open}
      trigger={<Button variant="destructive">Delete deck…</Button>}
      title="Delete “Spanish”?"
      message="Its 1,204 cards move to the trash. You can undo this."
      confirmLabel="Delete"
      cancelLabel="Cancel"
      destructive
      onConfirm={() => undefined}
    />
  );
}

function PopoverDemo({ open }: { open: boolean }) {
  return (
    <Popover
      defaultOpen={open}
      title="Card info"
      trigger={<Button variant="secondary">Open popover</Button>}
    >
      <p className="text-reading text-label-2">Added 3 days ago. Next review tomorrow.</p>
      <div className="mt-3 flex justify-end">
        <PopoverClose>
          <Button size="sm">Close</Button>
        </PopoverClose>
      </div>
    </Popover>
  );
}

const LEARN_AHEAD =
  "If nothing else is due, cards you are still learning are shown up to this many minutes early.";

/** Settings-style rows with a titled group and ⓘ explanations (AW-SETTINGS). */
function InfoHoverDemo({ open }: { open: boolean }) {
  return (
    <div className="flex w-full max-w-xl flex-col gap-6">
      <FormSection
        header="Study"
        headerStyle="title"
        info={{ text: "Applies to every deck.", label: "About Study" }}
      >
        <FormRow label="Learn ahead" info={{ text: LEARN_AHEAD, label: "About Learn ahead" }}>
          <Toggle aria-label="Learn ahead" defaultChecked />
        </FormRow>
        <FormRow label="Show remaining counts">
          <Toggle aria-label="Show remaining counts" />
        </FormRow>
      </FormSection>
      {open && (
        <div className="flex min-h-40 items-start">
          <InfoHover label="About Learn ahead (open)" defaultOpen>
            {LEARN_AHEAD}
          </InfoHover>
        </div>
      )}
    </div>
  );
}

function ToastDemo() {
  const [toaster] = useState(() => createToaster({ maxVisible: 3 }));
  useEffect(() => {
    toaster.show({ title: "Deck exported", kind: "success", duration: Infinity });
    toaster.undoable(
      "Deleted 3 cards",
      { label: "Undo", onUndo: () => undefined },
      { duration: Infinity },
    );
    toaster.show({
      title: "Sync didn't finish",
      description: "The server could not be reached.",
      kind: "error",
      duration: Infinity,
    });
    return () => {
      toaster.dismiss();
    };
  }, [toaster]);
  return <ToastViewport label="Notifications" closeLabel="Dismiss" toaster={toaster} />;
}

/** A message with a second line and an action: the action goes under the text (TOAST-ACTION). */
function ToastActionDemo() {
  const [toaster] = useState(() => createToaster({ maxVisible: 3 }));
  useEffect(() => {
    toaster.show({
      title: "Automatic backups aren’t working",
      description:
        "Your latest changes aren’t backed up. Check Database can find and repair problems.",
      kind: "error",
      duration: Infinity,
      action: { label: "Check Database", onAction: () => undefined },
    });
    return () => {
      toaster.dismiss();
    };
  }, [toaster]);
  return <ToastViewport label="Notifications" closeLabel="Dismiss" toaster={toaster} />;
}

export const OVERLAY_SECTIONS: GallerySection[] = [
  {
    id: "overlays",
    title: "Overlay triggers",
    group: "Overlays",
    covers: [
      "Dialog",
      "DialogClose",
      "Sheet",
      "Alert",
      "Popover",
      "PopoverClose",
      "Menu",
      "ContextMenu",
    ],
    render: () => (
      <>
        <Variant label="closed (open states: see the isolated entries)">
          <DialogDemo open={false} />
          <SheetDemo open={false} />
          <AlertDemo open={false} />
          <PopoverDemo open={false} />
          <Menu label="Deck actions" trigger={<Button variant="secondary">Open menu</Button>}>
            <MenuContent />
          </Menu>
        </Variant>
        <Variant label="context menu (right-click the box)">
          <ContextMenu label="Card actions" content={<MenuContent />}>
            <div className="grid h-24 w-64 place-items-center rounded-lg border border-dashed border-separator text-ui text-label-2">
              Right-click here
            </div>
          </ContextMenu>
        </Variant>
      </>
    ),
  },
  {
    id: "dialog-open",
    title: "Dialog (open)",
    group: "Overlays",
    covers: ["Dialog"],
    isolated: true,
    render: () => (
      <Inline>
        <DialogDemo open />
      </Inline>
    ),
  },
  {
    id: "sheet-open",
    title: "Sheet (open)",
    group: "Overlays",
    covers: ["Sheet"],
    isolated: true,
    render: () => (
      <Inline>
        <SheetDemo open />
      </Inline>
    ),
  },
  {
    id: "alert-open",
    title: "Alert (open)",
    group: "Overlays",
    covers: ["Alert"],
    isolated: true,
    render: () => (
      <Inline>
        <AlertDemo open />
      </Inline>
    ),
  },
  {
    id: "popover-open",
    title: "Popover (open)",
    group: "Overlays",
    covers: ["Popover"],
    isolated: true,
    render: () => (
      <Inline>
        <PopoverDemo open />
      </Inline>
    ),
  },
  {
    id: "info-hover",
    title: "Info hover in a grouped form",
    group: "Overlays",
    covers: ["InfoHover", "InfoBeside", "FormSection", "FormRow"],
    render: () => <InfoHoverDemo open={false} />,
  },
  {
    id: "info-hover-open",
    title: "Info hover (open)",
    group: "Overlays",
    covers: ["InfoHover"],
    isolated: true,
    render: () => <InfoHoverDemo open />,
  },
  {
    id: "menu-open",
    title: "Menu (open)",
    group: "Overlays",
    covers: [
      "Menu",
      "MenuItem",
      "MenuCheckboxItem",
      "MenuRadioGroup",
      "MenuRadioItem",
      "MenuSeparator",
      "MenuGroup",
      "Submenu",
    ],
    isolated: true,
    render: () => (
      <Inline>
        <Menu
          label="Deck actions"
          defaultOpen
          trigger={<Button variant="secondary">Open menu</Button>}
        >
          <MenuContent />
        </Menu>
      </Inline>
    ),
  },
  {
    id: "toast",
    title: "Toast",
    group: "Overlays",
    covers: ["ToastViewport"],
    isolated: true,
    render: () => <ToastDemo />,
  },
  {
    id: "toast-action",
    title: "Toast with a long message and an action",
    group: "Overlays",
    covers: [],
    isolated: true,
    render: () => <ToastActionDemo />,
  },
];
