import { useState } from "react";
import { SidebarControls } from "./packPanel/PackPanelHeader";
import { PackPanelLoaded } from "./packPanel/PackPanelLoaded";

import type { PackPanelProps } from "./packPanel/types";
import { usePackPanelActions } from "./packPanel/usePackPanelActions";

export function PackPanel(props: PackPanelProps) {
  const [renaming, setRenaming] = useState(false);
  const { details } = props;
  const actions = usePackPanelActions({
    ...props,
    packId: details?.pack.id ?? null,
    setRenaming,
  });
  if (!details)
    return (
      <>
        {props.onShowSidebar && (
          <header className="topbar">
            <SidebarControls onShow={props.onShowSidebar} />
          </header>
        )}
        <div className="loading" role="status">
          Opening pack…
        </div>
      </>
    );
  return (
    <PackPanelLoaded
      key={details.pack.id}
      {...props}
      details={details}
      actions={actions}
      renaming={renaming}
      setRenaming={setRenaming}
    />
  );
}
