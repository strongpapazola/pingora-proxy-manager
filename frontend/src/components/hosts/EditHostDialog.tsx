import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Edit, CornerDownRight, ArrowRightLeft, Trash2, Plus, ShieldAlert, Server } from "lucide-react";
import type { Host, Location, Header } from "@/hooks/useHosts";
import { toast } from "sonner";
import { useAddLocation, useDeleteLocation, useAddHostHeader, useDeleteHostHeader } from "@/hooks/useHosts";
import { useTranslation } from "react-i18next";
import { hasAdvancedConfig, parseOptionalNumber } from "@/lib/hostForm";
import { HostSettingsForm } from "./HostSettingsForm";

interface EditHostDialogProps {
  host: Host;
  onClose: () => void;
  returnFocus: () => void;
}

const createLocationForm = (location?: Partial<Location>): Location => ({
  path: location?.path ?? "/",
  target: location?.target ?? "",
  scheme: location?.scheme ?? "http",
  rewrite: location?.rewrite ?? false,
  verify_ssl: location?.verify_ssl ?? true,
  upstream_sni: location?.upstream_sni || "",
  connection_timeout_ms: location?.connection_timeout_ms ?? null,
  read_timeout_ms: location?.read_timeout_ms ?? null,
  write_timeout_ms: location?.write_timeout_ms ?? null,
  max_request_body_bytes: location?.max_request_body_bytes ?? null,
});

export function EditHostDialog({ host, onClose, returnFocus }: EditHostDialogProps) {
  const { t } = useTranslation();
  const addLocationMutation = useAddLocation();
  const deleteLocationMutation = useDeleteLocation();
  const addHeaderMutation = useAddHostHeader();
  const deleteHeaderMutation = useDeleteHostHeader();

  const [showAdvancedLocationConfig, setShowAdvancedLocationConfig] = useState(false);
  const [editingLocationPath, setEditingLocationPath] = useState<string | null>(null);
  const [newLocation, setNewLocation] = useState<Location>(() => createLocationForm());
  const [newHeader, setNewHeader] = useState<Omit<Header, 'id'>>({ name: "", value: "", target: "request" });

  const handleAddLocation = () => {
    if (!host || !newLocation.path || !newLocation.target) return;
    addLocationMutation.mutate({ domain: host.domain, location: newLocation }, {
        onSuccess: () => {
            setEditingLocationPath(null);
            setShowAdvancedLocationConfig(false);
            setNewLocation(createLocationForm());
        }
    });
  };

  const handleEditLocation = (location: Location) => {
    setEditingLocationPath(location.path);
    setShowAdvancedLocationConfig(hasAdvancedConfig(location));
    setNewLocation(createLocationForm(location));
  };

  const resetLocationForm = () => {
    setEditingLocationPath(null);
    setShowAdvancedLocationConfig(false);
    setNewLocation(createLocationForm());
  };

  const handleDeleteLocation = (path: string) => {
    if (!host) return;
    deleteLocationMutation.mutate({ domain: host.domain, path });
  };

  const handleAddHeader = () => {
    if (!host || !newHeader.name || !newHeader.value) return toast.warning(t('hosts.headerWarning'));
    addHeaderMutation.mutate({ domain: host.domain, header: newHeader }, {
        onSuccess: () => {
            setNewHeader({ name: "", value: "", target: "request" });
            toast.success(t('hosts.headerAddSuccess'));
        },
        onError: (error) => {
            toast.error(t('hosts.headerAddError', { error: error.message }));
        }
    });
  };

  const handleDeleteHeader = (headerId: number) => {
    if (!host) return;
    if (!confirm(t('hosts.headerDeleteConfirm'))) return;
    deleteHeaderMutation.mutate({ domain: host.domain, headerId }, {
        onSuccess: () => {
            toast.success(t('hosts.headerDeleteSuccess'));
        },
        onError: (error) => {
            toast.error(t('hosts.headerDeleteError', { error: error.message }));
        }
    });
  };

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl sm:max-h-[90vh]" onCloseAutoFocus={event => {
        event.preventDefault();
        returnFocus();
      }}>
        <DialogHeader>
          <DialogTitle>{t("hosts.editHost")}</DialogTitle>
          <DialogDescription className="font-mono" dir="ltr">{host.domain}</DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="settings" className="w-full min-w-0">
          <TabsList className="mb-4 grid w-full grid-cols-3 items-stretch gap-1 sm:mb-5 max-sm:[&>button]:px-1 max-sm:[&>button]:text-xs max-sm:[&_svg]:hidden">
            <TabsTrigger value="settings" className="flex items-center gap-2">
              <Server className="h-4 w-4" /> {t('hosts.hostSettings')}
            </TabsTrigger>
            <TabsTrigger value="locations" className="flex items-center gap-2">
              <CornerDownRight className="h-4 w-4" /> {t('hosts.locations')} ({host?.locations?.length || 0})
            </TabsTrigger>
            <TabsTrigger value="headers" className="flex items-center gap-2">
              <Plus className="h-4 w-4" /> {t('hosts.customHeaders')} ({host?.headers?.length || 0})
            </TabsTrigger>
          </TabsList>

          {/* Keep unsaved settings when the user switches to locations or headers. */}
          <TabsContent value="settings" forceMount className="space-y-5 data-[state=inactive]:hidden">
            <HostSettingsForm host={host} onSaved={onClose} />
          </TabsContent>

          <TabsContent value="locations" className="space-y-6 pt-2">
            <div className="border-t pt-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground mb-4">
                <Plus className="h-4 w-4" /> {t('hosts.addPathRouting')}
              </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                <div className="grid gap-2">
                  <Label className="text-xs">{t('hosts.pathPrefix')}</Label>
                  <Input value={newLocation.path} onChange={e => setNewLocation({...newLocation, path: e.target.value})} placeholder="/api" className="text-sm" disabled={editingLocationPath !== null} />
                </div>
                <div className="grid gap-2">
                  <Label className="text-xs">{t('hosts.target')}</Label>
                  <Input value={newLocation.target} onChange={e => setNewLocation({...newLocation, target: e.target.value})} placeholder="10.0.0.5:3000, 10.0.0.6:3000" className="text-sm font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                <div className="grid gap-2">
                  <Label className="text-xs">{t('hosts.scheme')}</Label>
                  <Select value={newLocation.scheme} onValueChange={v => setNewLocation({...newLocation, scheme: v as Location["scheme"]})}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="http">http</SelectItem>
                      <SelectItem value="https">https</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                 <div className="flex flex-col gap-2">
                    <div className="flex items-center space-x-2">
                       <input 
                         type="checkbox"
                         id="loc_verify_ssl" 
                         className="size-4 shrink-0 rounded border-input text-primary focus:ring-primary"
                         checked={newLocation.verify_ssl ?? true}
                         onChange={(e) => setNewLocation({...newLocation, verify_ssl: e.target.checked})}
                       />
                       <Label htmlFor="loc_verify_ssl" className="cursor-pointer text-xs text-muted-foreground">
                           {t('hosts.verifySsl')}
                       </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                       <input
                         type="checkbox"
                         id="rewrite"
                         className="size-4 shrink-0 rounded border-input text-primary focus:ring-primary"
                         checked={newLocation.rewrite || false}
                         onChange={(e) => setNewLocation({...newLocation, rewrite: e.target.checked})}
                       />
                       <Label htmlFor="rewrite" className="cursor-pointer text-xs text-muted-foreground">{t('hosts.stripPath')}</Label>
                     </div>
                 </div>
                <div className="flex flex-wrap gap-2">
                  {editingLocationPath && (
                    <Button type="button" variant="outline" className="h-9" onClick={resetLocationForm}>
                      {t('common.cancel')}
                    </Button>
                  )}
                  <Button className="h-9" onClick={handleAddLocation} disabled={addLocationMutation.isPending}>
                    <Plus className="h-4 w-4 mr-2" /> {editingLocationPath ? t('common.saveChanges') : t('common.add')}
                  </Button>
                </div>
              </div>
              <div className="mt-4 grid gap-2">
                  <Label htmlFor="loc_upstream_sni" className="text-xs text-muted-foreground">{t('hosts.upstreamSni')}</Label>
                  <Input 
                    id="loc_upstream_sni"
                    value={newLocation.upstream_sni || ""} 
                    onChange={e => setNewLocation({...newLocation, upstream_sni: e.target.value})} 
                    placeholder={newLocation.target?.split(',')[0]?.split(':')[0] || t('hosts.upstreamSniPlaceholder')}
                    className="h-8 text-xs"
                  />
              </div>
              <div className="mt-4 border-t pt-4 space-y-3">
                <div className="flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="loc_show_advanced_config"
                    className="size-4 shrink-0 rounded border-input text-primary focus:ring-primary"
                    checked={showAdvancedLocationConfig}
                    onChange={(e) => setShowAdvancedLocationConfig(e.target.checked)}
                  />
                  <Label htmlFor="loc_show_advanced_config" className="cursor-pointer text-xs font-medium">
                    {t('hosts.showAdvancedConfig')}
                  </Label>
                </div>

                {showAdvancedLocationConfig && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label className="text-xs text-muted-foreground">{t('hosts.connectionTimeoutMs')}</Label>
                      <Input
                        type="number"
                        min="1"
                        value={newLocation.connection_timeout_ms ?? ""}
                        onChange={e => setNewLocation({ ...newLocation, connection_timeout_ms: parseOptionalNumber(e.target.value) })}
                        placeholder="500"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label className="text-xs text-muted-foreground">{t('hosts.readTimeoutMs')}</Label>
                      <Input
                        type="number"
                        min="1"
                        value={newLocation.read_timeout_ms ?? ""}
                        onChange={e => setNewLocation({ ...newLocation, read_timeout_ms: parseOptionalNumber(e.target.value) })}
                        placeholder="10000"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label className="text-xs text-muted-foreground">{t('hosts.writeTimeoutMs')}</Label>
                      <Input
                        type="number"
                        min="1"
                        value={newLocation.write_timeout_ms ?? ""}
                        onChange={e => setNewLocation({ ...newLocation, write_timeout_ms: parseOptionalNumber(e.target.value) })}
                        placeholder="5000"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid gap-2">
                      <Label className="text-xs text-muted-foreground">{t('hosts.maxRequestBodyBytes')}</Label>
                      <Input
                        type="number"
                        min="1"
                        value={newLocation.max_request_body_bytes ?? ""}
                        onChange={e => setNewLocation({ ...newLocation, max_request_body_bytes: parseOptionalNumber(e.target.value) })}
                        placeholder="10485760"
                        className="h-8 text-xs"
                      />
                    </div>
                    <p className="text-xs text-muted-foreground md:col-span-2">
                      {t('hosts.locationOverrideHelp')} {t('hosts.advancedConfigHelp')}
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <Label className="text-base">{t('hosts.configuredLocations')}</Label>
              {host?.locations?.length === 0 && (
                <div className="text-sm text-muted-foreground p-8 text-center border rounded-lg bg-muted/10">
                  {t('hosts.noLocations')}
                </div>
              )}
              {host?.locations?.map((loc) => (
                <div key={loc.path} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-3 bg-card rounded-lg border shadow-sm transition-[background-color] hover:border-primary/30">
                  <div className="flex min-w-0 items-center gap-3 flex-wrap">
                    <CornerDownRight className="h-4 w-4 text-muted-foreground" />
                    <Badge variant="secondary" className="font-mono">{loc.path}</Badge>
                    <ArrowRightLeft className="h-3 w-3 text-muted-foreground" />
                    <span className="font-mono text-sm font-semibold">{loc.scheme}://{loc.target}</span>
                    {loc.upstream_sni && (
                      <Badge variant="outline" className="text-xs text-muted-foreground">
                        SNI: {loc.upstream_sni}
                      </Badge>
                    )}
                    {loc.verify_ssl === false && (
                      <Badge variant="destructive" className="text-xs h-5 flex items-center gap-1">
                        <ShieldAlert className="h-3 w-3" /> {t('hosts.noSslVerify')}
                      </Badge>
                    )}
                    {(loc.connection_timeout_ms || loc.read_timeout_ms || loc.write_timeout_ms || loc.max_request_body_bytes) && (
                      <Badge variant="outline" className="text-xs text-muted-foreground">
                        {t('hosts.advancedConfig')}
                      </Badge>
                    )}
                    {loc.rewrite && (
                      <Badge variant="secondary" className="text-xs h-5 bg-warning/10 text-warning">
                        {t('hosts.stripped')}
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="icon" onClick={() => handleEditLocation(loc)} className="h-8 w-8">
                      <Edit className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => handleDeleteLocation(loc.path)} disabled={deleteLocationMutation.isPending} className="h-8 w-8 text-destructive hover:bg-destructive/10">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="headers" className="space-y-6 pt-2">
            <div className="border-t pt-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground mb-4">
                  <Plus className="h-4 w-4" /> {t('hosts.addNewHeader')}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                    <div className="grid gap-2">
                        <Label className="text-xs">{t('hosts.headerName')}</Label>
                        <Input 
                            value={newHeader.name} 
                            onChange={e => setNewHeader({...newHeader, name: e.target.value})} 
                            placeholder="X-Custom-Header" 
                            className="text-sm font-mono"
                        />
                    </div>
                    <div className="grid gap-2">
                        <Label className="text-xs">{t('hosts.headerValue')}</Label>
                        <Input 
                            value={newHeader.value} 
                            onChange={e => setNewHeader({...newHeader, value: e.target.value})} 
                            placeholder="my-value" 
                            className="text-sm font-mono"
                        />
                    </div>
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-4">
                    <div className="grid min-w-0 gap-2 sm:w-[180px]">
                        <Label className="text-xs">{t('hosts.targetType')}</Label>
                        <Select 
                            value={newHeader.target} 
                            onValueChange={v => setNewHeader({...newHeader, target: v as "request" | "response"})}
                        >
                            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="request">{t('hosts.requestHeader')}</SelectItem>
                                <SelectItem value="response">{t('hosts.responseHeader')}</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <Button className="sm:ms-auto h-9" onClick={handleAddHeader} disabled={addHeaderMutation.isPending}>
                        <Plus className="h-4 w-4 mr-2" /> {t('hosts.addHeader')}
                    </Button>
                </div>
            </div>

            <div className="space-y-3">
                <Label className="text-base">{t('hosts.configuredHeaders')}</Label>
                {host?.headers?.length === 0 && (
                  <div className="text-sm text-muted-foreground p-8 text-center border rounded-lg bg-muted/10">
                    {t('hosts.noHeaders')}
                  </div>
                )}
                {host?.headers && host.headers.length > 0 && (
                  <div className="min-w-0">
                    <Table className="stacked-table">
                        <TableHeader className="bg-muted/50">
                            <TableRow>
                                <TableHead>{t('hosts.headerName')}</TableHead>
                                <TableHead>{t('hosts.headerValue')}</TableHead>
                                <TableHead>{t('hosts.targetType')}</TableHead>
                                <TableHead className="w-[80px] text-right">{t('common.actions')}</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {host?.headers?.map((header) => (
                                <TableRow key={header.id} className="hover:bg-muted/30">
                                    <TableCell className="font-mono text-sm font-medium">{header.name}</TableCell>
                                    <TableCell data-label={t('hosts.headerValue')} className="font-mono text-sm">{header.value}</TableCell>
                                    <TableCell data-label={t('hosts.targetType')}>
                                      <Badge variant={header.target === 'request' ? 'default' : 'outline'} className="capitalize text-xs">
                                        {header.target}
                                      </Badge>
                                    </TableCell>
                                    <TableCell className="text-end">
                                        <Button variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => handleDeleteHeader(header.id)} disabled={deleteHeaderMutation.isPending} className="h-8 w-8 text-destructive hover:bg-destructive/10">
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                  </div>
                )}
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
