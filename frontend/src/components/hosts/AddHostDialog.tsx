import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { HostSettingsForm } from "./HostSettingsForm";

interface AddHostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddHostDialog({ open, onOpenChange }: AddHostDialogProps) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button className="min-h-11 whitespace-normal wrap-anywhere ps-3.5 sm:min-h-10">
          <Plus className="h-4 w-4" /> {t('hosts.addHost')}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl sm:max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>{t('hosts.addNewHost')}</DialogTitle>
          <DialogDescription>{t('hosts.addDescription')}</DialogDescription>
        </DialogHeader>
        <HostSettingsForm onSaved={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
