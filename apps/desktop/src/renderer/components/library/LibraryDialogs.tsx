import { appTokens } from "../../../theme/appTokens";
import { RenameDialog } from "../RenameDialog";
import { TelegramAuthDialog } from "../TelegramAuthDialog";
import type { LibraryProps } from "./types";
import type { LibraryModel } from "./useLibraryModel";

export function LibraryDialogs({
  model,
  props,
}: {
  model: LibraryModel;
  props: LibraryProps;
}) {
  return (
    <>
      <RenameDialog
        open={model.createDialogOpen}
        title="New pack"
        label="Pack name"
        initialValue=""
        onConfirm={model.handleCreate}
        onClose={() => model.setCreateDialogOpen(false)}
      />
      {model.renamePack && (
        <RenameDialog
          open
          title={appTokens.copy.dialogs.renamePack}
          initialValue={model.renamePack.name}
          onConfirm={model.handleRenameConfirm}
          onClose={() => model.setRenamePack(null)}
        />
      )}
      <TelegramAuthDialog
        open={model.telegramDialogOpen}
        state={props.telegramState}
        onClose={() => model.setTelegramDialogOpen(false)}
        onSubmitTdlibParameters={props.onSubmitTelegramTdlibParameters}
        onSubmitPhoneNumber={props.onSubmitTelegramPhoneNumber}
        onSubmitCode={props.onSubmitTelegramCode}
        onSubmitPassword={props.onSubmitTelegramPassword}
      />
    </>
  );
}
