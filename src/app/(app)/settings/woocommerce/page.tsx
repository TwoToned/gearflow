"use client";
// use-client: interactive form (react-hook-form + client validation) (R-8.1.1)

import { useMemo, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useServerMutation } from "@/hooks/use-server-mutation";
import { useServerQuery } from "@/hooks/use-server-query";
import {
  Copy,
  Eye,
  EyeOff,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  SkipForward,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";

import {
  wooCommerceIntegrationSchema,
  type WooCommerceIntegrationFormValues,
} from "@/lib/validations/woocommerce";
import {
  getWooCommerceIntegration,
  updateWooCommerceIntegration,
  regenerateWebhookSecret,
  rotateWebhookToken,
  getWooCommerceOrderLogs,
  getLastPayloadMetaKeys,
  retryFailedOrder,
} from "@/server/woocommerce";
import { useLocations } from "@/hooks/use-locations";
import { useActiveOrganization } from "@/lib/auth-client";

import { Button } from "@/components/ui/button";
import { SettingsHeaderActions } from "@/components/settings/settings-header-slot";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FormSection, SettingsCard } from "@/components/layout/page-layouts";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FadeIn } from "@/components/ui/motion";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const projectTypeOptions = [
  { value: "DRY_HIRE", label: "Dry Hire" },
  { value: "WET_HIRE", label: "Wet Hire" },
  { value: "INSTALLATION", label: "Installation" },
  { value: "TOUR", label: "Tour" },
  { value: "CORPORATE", label: "Corporate" },
  { value: "THEATRE", label: "Theatre" },
  { value: "FESTIVAL", label: "Festival" },
  { value: "CONFERENCE", label: "Conference" },
  { value: "OTHER", label: "Other" },
];

const dateFormatOptions = [
  { value: "auto", label: "Auto-detect" },
  { value: "DD/MM/YYYY", label: "DD/MM/YYYY (Australian)" },
  { value: "MM/DD/YYYY", label: "MM/DD/YYYY (US)" },
  { value: "ISO", label: "ISO 8601 (YYYY-MM-DD)" },
];

export default function WooCommerceSettingsPage() {
  const { data: activeOrg } = useActiveOrganization();
  const orgId = activeOrg?.id;
  const [showSecret, setShowSecret] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [showMetaDetect, setShowMetaDetect] = useState(false);
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);

  const { data: integration, isLoading, refetch: refetchIntegration } = useServerQuery({
    queryKey: ["woocommerce-integration", orgId],
    queryFn: () => getWooCommerceIntegration(),
    enabled: !!orgId,
  });

  const { data: orderLogs, refetch: refetchLogs } = useServerQuery({
    queryKey: ["woocommerce-logs", orgId],
    queryFn: () => getWooCommerceOrderLogs({ pageSize: 10 }),
    enabled: !!orgId,
  });

  const { data: metaKeys } = useServerQuery({
    queryKey: ["woocommerce-meta-keys", orgId],
    queryFn: () => getLastPayloadMetaKeys(),
    enabled: !!orgId && showMetaDetect,
  });

  // Reactive locations (Convex). The org-scoped list returns all rows; map to the
  // {id,name} shape the select needs, default-location-first then alphabetical.
  const locationsDocs = useLocations(orgId);
  const locationsList = useMemo<{ id: string; name: string }[] | undefined>(
    () =>
      locationsDocs
        ? [...locationsDocs]
            .sort(
              (a, b) =>
                Number(b.isDefault ?? false) - Number(a.isDefault ?? false) ||
                a.name.localeCompare(b.name),
            )
            .map((l) => ({ id: l.id, name: l.name }))
        : undefined,
    [locationsDocs],
  );

  const form = useForm<WooCommerceIntegrationFormValues>({
    resolver: zodResolver(wooCommerceIntegrationSchema),
    defaultValues: {
      isEnabled: false,
      storeUrl: "",
      productMatchField: "sku",
      customFieldKey: "",
      rentalStartKey: "",
      rentalEndKey: "",
      eventStartKey: "",
      deliveryAddressKey: "",
      notesKey: "",
      locationMetaKey: "",
      defaultLocationId: "",
      dateFormat: "auto",
      defaultProjectType: "DRY_HIRE",
      autoConfirmEnquiry: false,
      notifyUserIds: [],
    },
    values: integration
      ? {
          isEnabled: integration.isEnabled,
          storeUrl: integration.storeUrl || "",
          productMatchField: integration.productMatchField as "sku" | "custom_field" | "name",
          customFieldKey: integration.customFieldKey || "",
          rentalStartKey: integration.rentalStartKey || "",
          rentalEndKey: integration.rentalEndKey || "",
          eventStartKey: integration.eventStartKey || "",
          deliveryAddressKey: integration.deliveryAddressKey || "",
          notesKey: integration.notesKey || "",
          locationMetaKey: integration.locationMetaKey || "",
          defaultLocationId: integration.defaultLocationId || "",
          dateFormat: (integration.dateFormat || "auto") as "auto" | "DD/MM/YYYY" | "MM/DD/YYYY" | "ISO",
          defaultProjectType: integration.defaultProjectType as WooCommerceIntegrationFormValues["defaultProjectType"],
          autoConfirmEnquiry: integration.autoConfirmEnquiry,
          notifyUserIds: integration.notifyUserIds || [],
        }
      : undefined,
  });

  const saveMutation = useServerMutation({
    mutationFn: (data: WooCommerceIntegrationFormValues) => updateWooCommerceIntegration(data),
    onSuccess: () => {
      toast.success("WooCommerce settings saved");
      refetchIntegration();
    },
    onError: (e) => toast.error(e.message),
  });

  const regenMutation = useServerMutation({
    mutationFn: () => regenerateWebhookSecret(),
    onSuccess: () => {
      toast.success("Webhook secret regenerated");
      refetchIntegration();
    },
    onError: (e) => toast.error(e.message),
  });

  const rotateTokenMutation = useServerMutation({
    mutationFn: () => rotateWebhookToken(),
    onSuccess: () => {
      setRotateConfirmOpen(false);
      toast.success("Webhook URL rotated — update the Delivery URL in WooCommerce");
      refetchIntegration();
    },
    onError: (e) => toast.error(e.message),
  });

  const retryMutation = useServerMutation({
    mutationFn: (logId: string) => retryFailedOrder(logId),
    onSuccess: () => {
      toast.success("Order retry initiated");
      refetchLogs();
    },
    onError: (e) => toast.error(e.message),
  });

  const webhookUrl = typeof window !== "undefined" && integration?.webhookToken
    ? `${window.location.origin}/api/integrations/woocommerce/webhook/${integration.webhookToken}`
    : "";

  if (isLoading) {
    return <div className="text-muted">Loading...</div>;
  }

  return (
    <FadeIn>
    <div className="space-y-6">
      <div>
        <h2 className="t-heading text-ink">WooCommerce Integration</h2>
        <p className="text-[12px] text-muted">
          Automatically create jobs from WooCommerce orders.
        </p>
      </div>

      <form id="woocommerce-settings-form" onSubmit={form.handleSubmit((d) => saveMutation.mutate(d))} className="space-y-6">
        {/* Enable/Disable */}
        <SettingsCard className="flex items-center justify-between">
          <div>
            <Label>Enable Integration</Label>
            <p className="text-xs text-muted">
              When enabled, incoming WooCommerce webhooks will create jobs automatically.
            </p>
          </div>
          <Controller
            name="isEnabled"
            control={form.control}
            render={({ field }) => (
              <Switch checked={field.value} onCheckedChange={field.onChange} />
            )}
          />
        </SettingsCard>

        {/* Connection */}
        <SettingsCard>
          <FormSection title="Connection" description="Configure the webhook connection between WooCommerce and RVLT Flow.">
            <div className="sm:col-span-2 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="storeUrl">Store URL</Label>
              <Input
                id="storeUrl"
                {...form.register("storeUrl")}
                placeholder="https://www.yourstore.com"
              />
            </div>

            <div className="space-y-2">
              <Label>Webhook URL (copy to WooCommerce)</Label>
              <div className="flex gap-2">
                <Input
                  value={webhookUrl || "Not yet generated"}
                  readOnly
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="line"
                  size="icon"
                  disabled={!webhookUrl}
                  onClick={() => {
                    navigator.clipboard.writeText(webhookUrl);
                    toast.success("Copied to clipboard");
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="line"
                  size="icon"
                  onClick={() => setRotateConfirmOpen(true)}
                  disabled={rotateTokenMutation.isPending}
                >
                  <RefreshCw className={`h-4 w-4 ${rotateTokenMutation.isPending ? "animate-spin" : ""}`} />
                </Button>
              </div>
              <p className="text-xs text-muted">
                Rotating replaces the URL — you&apos;ll need to update the Delivery URL in WooCommerce&apos;s webhook settings.
              </p>
            </div>

            <div className="space-y-2">
              <Label>Webhook Secret</Label>
              <div className="flex gap-2">
                <Input
                  value={integration?.webhookSecret || "Not yet generated"}
                  readOnly
                  type={showSecret ? "text" : "password"}
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="line"
                  size="icon"
                  onClick={() => setShowSecret(!showSecret)}
                >
                  {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                <Button
                  type="button"
                  variant="line"
                  size="icon"
                  onClick={() => {
                    if (integration?.webhookSecret) {
                      navigator.clipboard.writeText(integration.webhookSecret);
                      toast.success("Secret copied to clipboard");
                    }
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="line"
                  size="icon"
                  onClick={() => regenMutation.mutate()}
                  disabled={regenMutation.isPending}
                >
                  <RefreshCw className={`h-4 w-4 ${regenMutation.isPending ? "animate-spin" : ""}`} />
                </Button>
              </div>
              <p className="text-xs text-muted">
                Paste this secret into WooCommerce webhook settings. Regenerating will invalidate the old secret.
              </p>
            </div>
            </div>
          </FormSection>
        </SettingsCard>

        {/* Product Matching */}
        <SettingsCard>
          <FormSection title="Product Matching" description="How to match WooCommerce products to RVLT Flow models.">
            <div className="sm:col-span-2 space-y-4">
            <div className="space-y-2">
              <Label>Match Strategy</Label>
              <Controller
                name="productMatchField"
                control={form.control}
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {field.value === "sku" ? "SKU → Model SKU / Model Number"
                          : field.value === "custom_field" ? "Custom meta field → Model ID"
                          : "Product name → Model name (fuzzy)"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sku">SKU → Model SKU / Model Number</SelectItem>
                      <SelectItem value="custom_field">Custom meta field → Model ID</SelectItem>
                      <SelectItem value="name">Product name → Model name (fuzzy)</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            {form.watch("productMatchField") === "custom_field" && (
              <div className="space-y-2">
                <Label htmlFor="customFieldKey">Custom Field Key</Label>
                <Input
                  id="customFieldKey"
                  {...form.register("customFieldKey")}
                  placeholder="e.g. gearflow_model_id"
                />
              </div>
            )}
            </div>
          </FormSection>
        </SettingsCard>

        {/* Date Field Mapping */}
        <SettingsCard>
          <FormSection
            title="Date Field Mapping"
            description="Map WooCommerce order meta fields to job dates."
          >
            <div className="sm:col-span-2 space-y-4">
            <button
              type="button"
              className="text-xs text-primary underline"
              onClick={() => setShowMetaDetect(!showMetaDetect)}
            >
              {showMetaDetect ? "Hide" : "Test & Detect"}
            </button>
            {showMetaDetect && (
              <MetaDetectPanel
                metaKeys={metaKeys}
                onSelectKey={(key) => {
                  // Auto-fill the first empty date field
                  if (!form.getValues("rentalStartKey")) {
                    form.setValue("rentalStartKey", key);
                  } else if (!form.getValues("rentalEndKey")) {
                    form.setValue("rentalEndKey", key);
                  } else if (!form.getValues("eventStartKey")) {
                    form.setValue("eventStartKey", key);
                  }
                  toast.success(`Mapped "${key}"`);
                }}
              />
            )}

            <div className="space-y-2">
              <Label>Date Format</Label>
              <Controller
                name="dateFormat"
                control={form.control}
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {dateFormatOptions.find((o) => o.value === field.value)?.label}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {dateFormatOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="rentalStartKey">Rental Start Key</Label>
                <Input
                  id="rentalStartKey"
                  {...form.register("rentalStartKey")}
                  placeholder="e.g. rental_start_date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="rentalEndKey">Rental End Key</Label>
                <Input
                  id="rentalEndKey"
                  {...form.register("rentalEndKey")}
                  placeholder="e.g. rental_end_date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="eventStartKey">Event Date Key</Label>
                <Input
                  id="eventStartKey"
                  {...form.register("eventStartKey")}
                  placeholder="e.g. event_date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deliveryAddressKey">Delivery Address Key</Label>
                <Input
                  id="deliveryAddressKey"
                  {...form.register("deliveryAddressKey")}
                  placeholder="e.g. delivery_address"
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="notesKey">Notes Key</Label>
              <Input
                id="notesKey"
                {...form.register("notesKey")}
                placeholder="e.g. order_notes"
              />
            </div>
            </div>
          </FormSection>
        </SettingsCard>

        {/* Location Mapping */}
        <SettingsCard>
          <FormSection title="Location Mapping" description="Map a WooCommerce order meta field to a job location. If the value matches an existing location it will be used; otherwise a new venue location is created automatically.">
            <div className="sm:col-span-2 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="locationMetaKey">Location Meta Key</Label>
              <Input
                id="locationMetaKey"
                {...form.register("locationMetaKey")}
                placeholder="e.g. venue_name or delivery_location"
              />
              <p className="text-xs text-muted">
                The WooCommerce order meta key containing the venue or delivery location name/address.
              </p>
            </div>

            <div className="space-y-2">
              <Label>Default Location (fallback)</Label>
              <Controller
                name="defaultLocationId"
                control={form.control}
                render={({ field }) => (
                  <Select value={field.value || ""} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {field.value
                          ? locationsList?.find(
                              (l) => l.id === field.value,
                            )?.name ?? "Unknown"
                          : "None (no fallback)"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">None (no fallback)</SelectItem>
                      {locationsList?.map((loc) => (
                        <SelectItem key={loc.id} value={loc.id}>
                          {loc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
              <p className="text-xs text-muted">
                Used when no location meta key is set, or the meta field is empty.
              </p>
            </div>
            </div>
          </FormSection>
        </SettingsCard>

        {/* Project Defaults */}
        <SettingsCard>
          <FormSection title="Job Defaults">
            <div className="sm:col-span-2 space-y-4">
            <div className="space-y-2">
              <Label>Default Job Type</Label>
              <Controller
                name="defaultProjectType"
                control={form.control}
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger className="w-full">
                      <SelectValue>
                        {projectTypeOptions.find((o) => o.value === field.value)?.label}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {projectTypeOptions.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="flex items-center justify-between">
              <div>
                <Label>Auto-advance to Quoting</Label>
                <p className="text-xs text-muted">
                  Set new jobs to Quoting instead of Enquiry.
                </p>
              </div>
              <Controller
                name="autoConfirmEnquiry"
                control={form.control}
                render={({ field }) => (
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                )}
              />
            </div>
            </div>
          </FormSection>
        </SettingsCard>

        {/* WordPress Setup Guide */}
        <div className="rounded-lg bg-card surface-ring overflow-hidden">
          <button
            type="button"
            className="flex w-full items-center justify-between p-5 sm:p-6"
            onClick={() => setShowSetupGuide(!showSetupGuide)}
          >
            <div className="text-left">
              <h3 className="t-heading text-ink">WordPress Setup Guide</h3>
              <p className="mt-0.5 text-[12px] text-muted">How to configure WooCommerce to send orders to RVLT Flow.</p>
            </div>
            {showSetupGuide ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showSetupGuide && (
            <div className="px-5 pb-5 sm:px-6 sm:pb-6 space-y-4 text-sm">
              <div className="space-y-2">
                <h4 className="font-medium">1. Create a Webhook</h4>
                <p className="text-muted">
                  In WordPress admin: WooCommerce &rarr; Settings &rarr; Advanced &rarr; Webhooks &rarr; Add Webhook
                </p>
                <ul className="list-disc pl-6 space-y-1 text-muted">
                  <li><strong>Name:</strong> RVLT Flow Project Creation</li>
                  <li><strong>Status:</strong> Active</li>
                  <li><strong>Topic:</strong> Order created</li>
                  <li><strong>Delivery URL:</strong> Copy the Webhook URL above</li>
                  <li><strong>Secret:</strong> Copy the Webhook Secret above</li>
                  <li><strong>API Version:</strong> WP REST API Integration v3</li>
                </ul>
              </div>

              <div className="space-y-2">
                <h4 className="font-medium">2. Save Custom Checkout Fields to Order Meta</h4>
                <p className="text-muted">
                  If your checkout has custom date fields (e.g. from a booking plugin), ensure they are saved
                  as order meta. Add this PHP snippet to your theme&apos;s <code className="text-xs bg-paper-2 px-1 py-0.5 rounded">functions.php</code>:
                </p>
                <pre className="bg-paper-2 p-3 rounded text-xs overflow-x-auto">{`add_action('woocommerce_checkout_update_order_meta', function($order_id) {
  $fields = ['rental_start_date', 'rental_end_date', 'event_date', 'delivery_address'];
  foreach ($fields as $field) {
    if (!empty($_POST[$field])) {
      update_post_meta($order_id, $field, sanitize_text_field($_POST[$field]));
    }
  }
});`}</pre>
                <p className="text-muted">
                  Adjust the field names to match your checkout form. Then set the same keys in the Date Field Mapping above.
                </p>
              </div>

              <div className="space-y-2">
                <h4 className="font-medium">3. Set Product SKUs</h4>
                <p className="text-muted">
                  For SKU matching: set each WooCommerce product&apos;s SKU to match the corresponding RVLT Flow model&apos;s SKU or Model Number.
                  Go to Products &rarr; Edit &rarr; Inventory &rarr; SKU.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Save */}
        <SettingsHeaderActions>
          <Button type="submit" form="woocommerce-settings-form" size="sm" loading={saveMutation.isPending} disabled={saveMutation.isPending}>
            Save settings
          </Button>
        </SettingsHeaderActions>
      </form>

      {/* Order Logs */}
      <SettingsCard>
        <FormSection title="Recent Orders" description="Webhook deliveries and processing results.">
          <div className="sm:col-span-2">
          {!orderLogs?.items?.length ? (
            <p className="text-sm text-muted">No orders received yet.</p>
          ) : (
            <div className="space-y-2">
              {orderLogs.items.map((log) => (
                <div
                  key={log.id}
                  className="flex items-start justify-between gap-4 rounded-md border p-3 text-sm"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusIcon status={log.status} />
                      <span className="font-mono font-medium">
                        #{log.wooOrderNumber || log.wooOrderId}
                      </span>
                      <StatusBadge status={log.status} />
                    </div>
                    {log.project && (
                      <p className="text-muted">
                        &rarr; {log.project.projectNumber} — {log.project.name}
                      </p>
                    )}
                    {log.errorMessage && (
                      <p className="text-destructive text-xs">{log.errorMessage}</p>
                    )}
                    {log.matchResults && (
                      <MatchSummary results={log.matchResults as unknown as MatchResult[]} />
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-muted">
                      {log.createdAt
                        ? formatDistanceToNow(new Date(log.createdAt), { addSuffix: true })
                        : ""}
                    </span>
                    {log.status === "FAILED" && (
                      <Button
                        variant="line"
                        size="sm"
                        onClick={() => retryMutation.mutate(log.id)}
                        disabled={retryMutation.isPending}
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          </div>
        </FormSection>
      </SettingsCard>

      {/* Rotate Webhook Token Dialog */}
      <Dialog
        open={rotateConfirmOpen}
        onOpenChange={(open) => {
          if (!open) setRotateConfirmOpen(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rotate Webhook URL</DialogTitle>
            <DialogDescription>
              The current webhook URL will stop working immediately. You&apos;ll
              need to paste the new URL into WooCommerce&apos;s webhook settings
              (Delivery URL) right after — any orders sent before you update it
              will fail delivery.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="line" onClick={() => setRotateConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={rotateTokenMutation.isPending}
              onClick={() => rotateTokenMutation.mutate()}
            >
              {rotateTokenMutation.isPending ? "Rotating..." : "Rotate URL"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </FadeIn>
  );
}

// ─── Sub-components ─────────────────────────────────────────────────────────

interface MatchResult {
  wooProductName: string;
  wooSku?: string;
  matched: boolean;
  modelName?: string;
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case "COMPLETED":
      return <CheckCircle2 className="h-4 w-4 text-green-500" />;
    case "FAILED":
      return <XCircle className="h-4 w-4 text-destructive" />;
    case "DUPLICATE":
      return <SkipForward className="h-4 w-4 text-muted" />;
    default:
      return <AlertTriangle className="h-4 w-4 text-yellow-500" />;
  }
}

function StatusBadge({ status }: { status: string }) {
  const badgeStatus = status === "COMPLETED" ? "ok"
    : status === "FAILED" ? "overbooked"
    : "neutral";
  return <Badge status={badgeStatus}>{status}</Badge>;
}

function MatchSummary({ results }: { results: MatchResult[] }) {
  const matched = results.filter((r) => r.matched).length;
  const total = results.length;
  if (matched === total) {
    return <p className="text-xs text-green-600">{total} product{total !== 1 ? "s" : ""} matched</p>;
  }
  return (
    <p className="text-xs text-yellow-600">
      {matched}/{total} products matched
      {results.filter((r) => !r.matched).map((r) => (
        <span key={r.wooProductName} className="block text-muted">
          No match: {r.wooProductName}{r.wooSku ? ` (${r.wooSku})` : ""}
        </span>
      ))}
    </p>
  );
}

function MetaDetectPanel({
  metaKeys,
  onSelectKey,
}: {
  metaKeys: { orderMeta: { key: string; value: string }[]; lineItemMeta: string[] } | null | undefined;
  onSelectKey: (key: string) => void;
}) {
  if (!metaKeys) {
    return (
      <div className="rounded-md border border-dashed p-4 text-center text-sm text-muted">
        <p>No webhook payload stored yet.</p>
        <p>Send a test order from WooCommerce to detect available meta fields.</p>
      </div>
    );
  }

  return (
    <div className="rounded-md border p-4 space-y-3">
      <p className="text-sm font-medium">Detected Meta Fields</p>
      <p className="text-xs text-muted">
        Click a key to map it to the next empty date field.
      </p>
      {metaKeys.orderMeta.length > 0 ? (
        <div className="space-y-1">
          {metaKeys.orderMeta.map((m) => (
            <button
              key={m.key}
              type="button"
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs hover:bg-accent"
              onClick={() => onSelectKey(m.key)}
            >
              <code className="font-mono">{m.key}</code>
              <span className="text-muted truncate ml-4 max-w-[200px]">
                {m.value}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted">No order-level meta fields found.</p>
      )}
    </div>
  );
}
