package com.billbull.backend.pos.settings;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.billbull.backend.common.BaseEntity;
import jakarta.persistence.*;

@Entity
@Table(name = "pos_settings")
public class PosSettings extends BaseEntity {

    @Column(name = "branch_id", unique = true)
    private Long branchId;

    // Session & terminal
    @Column(name = "max_terminals_per_branch")
    private Integer maxTerminalsPerBranch = 5;

    // Supervisor approval
    @Column(name = "require_supervisor_for_void")
    private Boolean requireSupervisorForVoid = false;

    /** Enterprise Console > POS Administration > Cash Movement Categories feature toggle
     *  (architectural review §7 / Phase 2 brief "Feature Toggle"): while false, category
     *  selection stays optional on new POS Cash Drop/Out movements; once true, every newly
     *  created movement for this branch must carry a category. Per-branch so multi-tenant/
     *  multi-branch rollouts can be staged rather than flipped globally. Never retroactive —
     *  historical movements without a category remain valid regardless of this flag. */
    @Column(name = "require_cash_movement_category")
    private Boolean requireCashMovementCategory = false;

    @Column(name = "supervisor_approval_mode", length = 20)
    // PIN (shared branch PIN) | PASSWORD (approver's login) | PERSONAL_PIN (approver's own till PIN)
    private String supervisorApprovalMode = "PIN";

    @Column(name = "supervisor_pin", length = 100)
    private String supervisorPin;

    /** Session Roaming Phase 9 — whether a cross-branch session transfer requires supervisor
     *  authorization. See {@code pos.session.PosSessionTransferPolicy}. Defaults to {@code true}
     *  (require it) so an unconfigured branch never silently allows an unauthorized cross-branch
     *  move; same-branch transfers are never gated by this flag. */
    @Column(name = "require_supervisor_for_cross_branch_transfer")
    private Boolean requireSupervisorForCrossBranchTransfer = true;

    /** Whether adding a cart line (or editing its price) below the product's minPrice/cost
     *  floor prompts for supervisor approval immediately, instead of only being caught by the
     *  checkout-time §2.4 gate in PosCheckoutController. Defaults false — off until an admin
     *  opts in, matching requireSupervisorForVoid's convention. */
    @Column(name = "require_price_override_approval")
    private Boolean requirePriceOverrideApproval = false;

    /** What happens to the delivery charge when a delivery order's goods are returned from the
     *  POS Delivery Settlement screen. See {@link PosDeliveryReturnChargePolicy}. Stored as the
     *  enum name; defaults to WAIVE so an unconfigured branch cancels the charge with the order
     *  rather than silently leaving a small uncollectable balance behind in the delivery list. */
    @Column(name = "delivery_return_charge_policy", length = 20)
    private String deliveryReturnChargePolicy = PosDeliveryReturnChargePolicy.WAIVE.name();

    /** When a POS delivery order becomes a sale — at dispatch, or as a Pro-forma Invoice that is
     *  converted at settlement. See {@link PosDeliveryWorkflowMode}. Stored as the enum name;
     *  defaults to DEFAULT_SETTLEMENT, which is how every delivery worked before the setting. */
    @Column(name = "delivery_workflow_mode", length = 30)
    private String deliveryWorkflowMode = PosDeliveryWorkflowMode.DEFAULT_SETTLEMENT.name();

    // Void behavior
    @Column(name = "void_mode", length = 20)
    private String voidMode = "VOID"; // VOID = strikethrough, DELETE = remove

    // Product Entry Mode — DIRECT_ADD (instant 1 qty) or OPEN_ENTRY_DIALOG (qty/price/discount first)
    @Column(name = "product_entry_mode", length = 30)
    private String productEntryMode = "DIRECT_ADD";

    // Cart view
    @Column(name = "cart_view_mode", length = 20)
    private String cartViewMode = "MINIMAL"; // MINIMAL or DETAILED

    // Detailed cart view — per-field toggles (only honored when cartViewMode = DETAILED)
    @Column(name = "cart_show_barcode")
    private Boolean cartShowBarcode = true;

    @Column(name = "cart_show_product_code")
    private Boolean cartShowProductCode = true;

    @Column(name = "cart_show_batch_number")
    private Boolean cartShowBatchNumber = true;

    @Column(name = "cart_show_serial_number")
    private Boolean cartShowSerialNumber = false;

    @Column(name = "cart_show_expiry_date")
    private Boolean cartShowExpiryDate = false;

    // Price check
    @Column(name = "price_check_show_stock")
    private Boolean priceCheckShowStock = true;

    // Z-Report control
    @Column(name = "z_report_access", length = 30)
    private String zReportAccess = "SUPERVISOR"; // ANY, SUPERVISOR, MAIN_POS

    // Cash drawer triggers — comma-separated subset of the supported keys below.
    // The drawer opens only for events whose key is present in this list.
    // Supported keys:
    //   CASH_PAYMENT     — successful cash payment completion
    //   RECEIPT_PRINT    — receipt printing
    //   CHANGE_RETURN    — change return transaction
    //   CASH_SETTLEMENT  — cash settlement selection
    //   CASH_DROP        — cash drop
    //   CASH_OUT         — cash out
    //   MANUAL_OPEN      — manual supervisor open
    @Column(name = "cash_drawer_triggers", length = 500)
    private String cashDrawerTriggers = "CASH_PAYMENT,CHANGE_RETURN,CASH_DROP,CASH_OUT,MANUAL_OPEN";

    // Receipt sharing
    @Column(name = "receipt_share_enabled")
    private Boolean receiptShareEnabled = true;

    @Column(name = "receipt_share_whatsapp")
    private Boolean receiptShareWhatsapp = true;

    @Column(name = "receipt_share_sms")
    private Boolean receiptShareSms = true;

    @Column(name = "receipt_share_email")
    private Boolean receiptShareEmail = true;

    // POS layout
    @Column(name = "default_layout", length = 20)
    private String defaultLayout = "classic"; // classic, compact, or focus

    @Column(name = "layout_hide_category_panel")
    private Boolean layoutHideCategoryPanel = false;

    @Column(name = "layout_hide_items_panel")
    private Boolean layoutHideItemsPanel = false;

    // Quick Checkout: Classic and Cart Focus show a tender rail (Cash / Card / Credit / Online /
    // BNPL + Add-ons) in place of the Functions panel and the Checkout button. Off = the classic
    // Functions panel with a Checkout button. No field initializer on purpose: a request that
    // omits the field must deserialize to null (keep the saved value), not to a default that
    // would switch it back. Null means "never set" and the till treats it as on.
    @Column(name = "layout_quick_checkout")
    private Boolean layoutQuickCheckout;

    // Comma-separated set of action button IDs that are hidden in the Cart Focus panel
    @Column(name = "layout_hidden_panel_buttons", length = 500)
    private String layoutHiddenPanelButtons = "";

    // Print template config — JSON blob for all POS receipt/invoice template settings
    @Column(name = "print_template_config", columnDefinition = "TEXT")
    private String printTemplateConfig;

    // Walk-in customer code
    @Column(name = "walk_in_customer_code", length = 50)
    private String walkInCustomerCode = "WALK-IN";

    /** Console > Behavior > Mandatory Customer. When true, a POS sale cannot be settled for the
     *  walk-in customer — the cashier must select (or create) a real customer first. Enforced in
     *  PosCheckoutController; the till's check at Checkout is only a courtesy. Defaults false. */
    @Column(name = "require_customer")
    private Boolean requireCustomer = false;

    // Auto-print receipt after payment
    @Column(name = "auto_print_receipt")
    private Boolean autoPrintReceipt = false;

    // NOTE: Tax Enabled / Tax Mode (taxInclusive) / Branch Default VAT Rate moved to
    // settings.branch.BranchTaxConfiguration (V45 migration) — tax is a branch-wide ERP
    // configuration, not a POS-specific setting. Resolve tax through
    // common.tax.BranchTaxResolutionService, never through PosSettings.

    /** Maximum allowed absolute cash variance on session close before supervisor approval is required.
     *  0 (default) = disabled (no gate). Uses branch currency. */
    @Column(name = "cash_variance_threshold", precision = 15, scale = 2)
    private java.math.BigDecimal cashVarianceThreshold = java.math.BigDecimal.ZERO;

    // Terminal lifecycle
    @Column(name = "require_terminal_approval")
    private Boolean requireTerminalApproval = false;

    @Column(name = "orphan_archive_days")
    private Integer orphanArchiveDays = 90;

    // Operating hours — OFF by default on every install until an admin opts in.
    // Branch-level, matching the per-branch scope of everything else on this entity.
    @Column(name = "operating_hours_enabled")
    private Boolean operatingHoursEnabled = false;

    @Column(name = "operating_start_time")
    private java.time.LocalTime operatingStartTime;

    @Column(name = "operating_end_time")
    private java.time.LocalTime operatingEndTime;

    /** Minutes of controlled grace between the Scheduled End Time
     *  ({@code operatingEndTime}) and <b>actual</b> Business Day closure. These are
     *  three distinct concepts and must not be conflated: the Scheduled End Time
     *  ends the normal operating period, the extension is a grace period during
     *  which trading continues on the same Trading Date, and only their sum is the
     *  point at which the Business Day closes and new sessions are refused.
     *  <p>Zero means the Business Day closes exactly at the Scheduled End Time.
     *  Must be short enough to expire before the next window opens — enforced by
     *  {@code PosOperatingHoursCalculator.isExtensionWithinBounds} at save time. */
    @Column(name = "business_day_extension_minutes")
    private Integer businessDayExtensionMinutes = 0;

    /** Per-branch switch for Business Day <i>window</i> enforcement — whether
     *  reaching actual closure genuinely blocks new sessions and selling. Kept
     *  deliberately separate from {@code businessDayLoginGateV2Enabled} (which
     *  governs the unrelated previous-unclosed-day gate) so the two rollouts can be
     *  staged independently.
     *  <p>Defaults to TRUE, and migration V75 backfills TRUE for existing branches:
     *  the agreed rollout is that any branch with a configured Business Day Window
     *  gets enforcement. A branch with the window disabled is unaffected regardless
     *  of this flag, since an unconfigured window resolves to UNRESTRICTED. */
    @Column(name = "business_day_window_enforcement_enabled")
    private Boolean businessDayWindowEnforcementEnabled = true;

    // ── Read-only projection of the Business Day schedule guard (never persisted) ──
    // Populated by PosSettingsService on the GET paths so the POS Console can disable
    // the Start/End controls and say why, instead of letting an admin type a change
    // that the backend will then refuse. Rendering convenience only:
    // PosSettingsService.save() is the control and re-derives this itself, under a row
    // lock, at the moment of the write.
    @Transient
    private boolean businessDayScheduleLocked;

    @Transient
    private int businessDayScheduleLockingSessionCount;

    @Transient
    private String businessDayScheduleLockReason;

    /** How the till shows an item's cost (V163): HIDDEN (null), NORMAL or COST_CODE.
     *  Null on purpose: absent from a partial POST means "leave it alone". */
    @Column(name = "cost_display_mode", length = 20)
    private String costDisplayMode;

    /** The tenant's cost cipher from Sales Settings, stamped on read so the till (and its
     *  offline copy of these settings) can write costs in code. Never persisted here. */
    @Transient
    private String costCodeKey;

    public String getCostDisplayMode() { return costDisplayMode; }
    public void setCostDisplayMode(String costDisplayMode) { this.costDisplayMode = costDisplayMode; }
    public String getCostCodeKey() { return costCodeKey; }
    public void setCostCodeKey(String costCodeKey) { this.costCodeKey = costCodeKey; }

    /** Cost code prefix / suffix / decimal mark from Sales Settings (V164), stamped on read like
     *  {@link #costCodeKey}. Never persisted here; null when unset. */
    @Transient
    private String costCodePrefix;
    @Transient
    private String costCodeSuffix;
    @Transient
    private String costCodeDecimalMark;

    public String getCostCodePrefix() { return costCodePrefix; }
    public void setCostCodePrefix(String costCodePrefix) { this.costCodePrefix = costCodePrefix; }
    public String getCostCodeSuffix() { return costCodeSuffix; }
    public void setCostCodeSuffix(String costCodeSuffix) { this.costCodeSuffix = costCodeSuffix; }
    public String getCostCodeDecimalMark() { return costCodeDecimalMark; }
    public void setCostCodeDecimalMark(String costCodeDecimalMark) { this.costCodeDecimalMark = costCodeDecimalMark; }

    /** Stage 3B.2B rollout switch (per-branch): OFF by default on every install and
     *  every existing branch. When (eventually) enabled, {@code openSession()}'s
     *  login/session-opening gate would become authoritative via
     *  {@code BusinessDayValidationService} instead of the legacy
     *  {@code PosBusinessDateService} pointer — see docs/business-day-architecture.md.
     *  As of Stage 3B.2A.5, this flag exists and is readable but is not consulted
     *  anywhere: flipping it currently has zero runtime effect. */
    @Column(name = "business_day_login_gate_v2_enabled")
    private Boolean businessDayLoginGateV2Enabled = false;

    // Session lifecycle
    @Column(name = "session_idle_timeout_minutes")
    private Integer sessionIdleTimeoutMinutes = 0; // 0 = disabled

    @Column(name = "session_max_duration_hours")
    private Integer sessionMaxDurationHours = 0; // 0 = disabled

    // Heartbeat
    @Column(name = "heartbeat_interval_seconds")
    private Integer heartbeatIntervalSeconds = 60;

    @Column(name = "offline_threshold_minutes")
    private Integer offlineThresholdMinutes = 15;

    @Column(name = "idle_threshold_minutes")
    private Integer idleThresholdMinutes = 5;

    // Terminal Auto-Archive lifecycle — OFF by default on every install until an admin opts in.
    @Column(name = "terminal_auto_archive_enabled")
    private Boolean terminalAutoArchiveEnabled = false;

    @Column(name = "terminal_archive_after_days")
    private Integer terminalArchiveAfterDays = 30;

    @Column(name = "terminal_archive_notify_before")
    private Boolean terminalArchiveNotifyBefore = true;

    @Column(name = "terminal_archive_warning_days")
    private Integer terminalArchiveWarningDays = 5;

    /** Controls who is authorized to perform the Business Day (Z Report) closing.
     *  false (default) = any authenticated POS user may close the day.
     *  true  = supervisor authorization required (same flow as void/price-override). */
    @Column(name = "require_supervisor_for_day_close")
    private Boolean requireSupervisorForDayClose = false;

    /** Console > Behavior > Closing Approval. When true, closing a POS session (the X-Report
     *  close) only goes through once an administrator (ADMIN / BRANCH_ADMIN / SUPER_ADMIN) has
     *  approved it with their own credentials — see {@code pos.auth.PosCloseApprovalService}.
     *  An administrator who is themselves signed in approves implicitly. Off by default so
     *  businesses that do not want the extra step are unaffected. */
    @Column(name = "require_admin_approval_for_session_close")
    private Boolean requireAdminApprovalForSessionClose = false;

    /** Same as {@link #requireAdminApprovalForSessionClose}, for the Business Day Close
     *  (Z-Report). Independent of {@link #requireSupervisorForDayClose}, which controls who may
     *  <em>perform</em> the close; this controls whether an administrator must approve it. */
    @Column(name = "require_admin_approval_for_day_close")
    private Boolean requireAdminApprovalForDayClose = false;

    /** Who may use the POS Functions/Actions buttons — see {@link PosFunctionAccessMode}.
     *  Branch-wide and template-independent: Classic, Cart Focus and Compact all honour it,
     *  so the rule cannot be sidestepped by switching screen templates. */
    @Column(name = "pos_function_access_mode", length = 30)
    private String posFunctionAccessMode = PosFunctionAccessMode.ALL_USERS.name();

    // ---- Credit Voucher expiry policy (per branch) -------------------------------------
    //
    // All three are nullable, and null means "not configured — use the global
    // sales.voucher.expiry-months default". That is what preserves the pre-existing
    // 12-month behaviour for every branch that never opens this setting.

    /**
     * {@code AUTO} — expire a voucher {@link #creditVoucherExpiryMonths} after it is issued.
     * {@code MANUAL} — expire every voucher on the fixed {@link #creditVoucherExpiryDate}.
     * {@code null} — no branch policy; the global property decides.
     */
    @Column(name = "credit_voucher_expiry_mode", length = 10)
    private String creditVoucherExpiryMode;

    /** Months a voucher stays valid under AUTO. {@code 0} is a real choice: never expires. */
    @Column(name = "credit_voucher_expiry_months")
    private Integer creditVoucherExpiryMonths;

    /** The fixed expiry date under MANUAL. */
    @Column(name = "credit_voucher_expiry_date")
    private java.time.LocalDate creditVoucherExpiryDate;

    // Getters & Setters

    public Long getBranchId() { return branchId; }
    public void setBranchId(Long branchId) { this.branchId = branchId; }

    public Integer getMaxTerminalsPerBranch() { return maxTerminalsPerBranch; }
    public void setMaxTerminalsPerBranch(Integer maxTerminalsPerBranch) { this.maxTerminalsPerBranch = maxTerminalsPerBranch; }

    public Boolean getRequireSupervisorForVoid() { return requireSupervisorForVoid; }
    public void setRequireSupervisorForVoid(Boolean requireSupervisorForVoid) { this.requireSupervisorForVoid = requireSupervisorForVoid; }

    public Boolean getRequireCashMovementCategory() { return requireCashMovementCategory; }
    public void setRequireCashMovementCategory(Boolean requireCashMovementCategory) { this.requireCashMovementCategory = requireCashMovementCategory; }

    public String getSupervisorApprovalMode() { return supervisorApprovalMode; }
    public void setSupervisorApprovalMode(String supervisorApprovalMode) { this.supervisorApprovalMode = supervisorApprovalMode; }

    public Boolean getRequireSupervisorForCrossBranchTransfer() { return requireSupervisorForCrossBranchTransfer; }
    public void setRequireSupervisorForCrossBranchTransfer(Boolean requireSupervisorForCrossBranchTransfer) { this.requireSupervisorForCrossBranchTransfer = requireSupervisorForCrossBranchTransfer; }

    public Boolean getRequirePriceOverrideApproval() { return requirePriceOverrideApproval; }
    public void setRequirePriceOverrideApproval(Boolean requirePriceOverrideApproval) { this.requirePriceOverrideApproval = requirePriceOverrideApproval; }

    public String getDeliveryReturnChargePolicy() { return deliveryReturnChargePolicy; }
    public void setDeliveryReturnChargePolicy(String deliveryReturnChargePolicy) { this.deliveryReturnChargePolicy = deliveryReturnChargePolicy; }

    /** The policy as an enum, never null — unknown or unset values resolve to WAIVE. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    public PosDeliveryReturnChargePolicy resolvedDeliveryReturnChargePolicy() {
        return PosDeliveryReturnChargePolicy.fromCode(deliveryReturnChargePolicy);
    }

    public String getDeliveryWorkflowMode() { return deliveryWorkflowMode; }
    public void setDeliveryWorkflowMode(String deliveryWorkflowMode) { this.deliveryWorkflowMode = deliveryWorkflowMode; }

    /** The workflow as an enum, never null — unknown or unset values resolve to DEFAULT_SETTLEMENT. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    public PosDeliveryWorkflowMode resolvedDeliveryWorkflowMode() {
        return PosDeliveryWorkflowMode.fromCode(deliveryWorkflowMode);
    }

    // ARCHFIX S5: never serialize the supervisor PIN (now a BCrypt hash) to the client. The setter
    // stays public so the save request body can still carry a new raw PIN (Jackson deserializes via
    // the setter; @JsonIgnore on the getter only blocks the OUTBOUND value).
    @com.fasterxml.jackson.annotation.JsonProperty(access = com.fasterxml.jackson.annotation.JsonProperty.Access.WRITE_ONLY)
    public String getSupervisorPin() { return supervisorPin; }
    public void setSupervisorPin(String supervisorPin) { this.supervisorPin = supervisorPin; }

    /** Whether a supervisor PIN is configured — lets the UI show "set/not set" without leaking it. */
    @com.fasterxml.jackson.annotation.JsonProperty(value = "supervisorPinSet", access = com.fasterxml.jackson.annotation.JsonProperty.Access.READ_ONLY)
    public boolean isSupervisorPinSet() {
        return supervisorPin != null && !supervisorPin.isBlank();
    }

    public String getVoidMode() { return voidMode; }
    public void setVoidMode(String voidMode) { this.voidMode = voidMode; }

    public String getProductEntryMode() { return productEntryMode; }
    public void setProductEntryMode(String productEntryMode) { this.productEntryMode = productEntryMode; }

    public String getCartViewMode() { return cartViewMode; }
    public void setCartViewMode(String cartViewMode) { this.cartViewMode = cartViewMode; }

    public Boolean getCartShowBarcode() { return cartShowBarcode; }
    public void setCartShowBarcode(Boolean cartShowBarcode) { this.cartShowBarcode = cartShowBarcode; }

    public Boolean getCartShowProductCode() { return cartShowProductCode; }
    public void setCartShowProductCode(Boolean cartShowProductCode) { this.cartShowProductCode = cartShowProductCode; }

    public Boolean getCartShowBatchNumber() { return cartShowBatchNumber; }
    public void setCartShowBatchNumber(Boolean cartShowBatchNumber) { this.cartShowBatchNumber = cartShowBatchNumber; }

    public Boolean getCartShowSerialNumber() { return cartShowSerialNumber; }
    public void setCartShowSerialNumber(Boolean cartShowSerialNumber) { this.cartShowSerialNumber = cartShowSerialNumber; }

    public Boolean getCartShowExpiryDate() { return cartShowExpiryDate; }
    public void setCartShowExpiryDate(Boolean cartShowExpiryDate) { this.cartShowExpiryDate = cartShowExpiryDate; }

    public Boolean getPriceCheckShowStock() { return priceCheckShowStock; }
    public void setPriceCheckShowStock(Boolean priceCheckShowStock) { this.priceCheckShowStock = priceCheckShowStock; }

    public String getZReportAccess() { return zReportAccess; }
    public void setZReportAccess(String zReportAccess) { this.zReportAccess = zReportAccess; }

    public String getCashDrawerTriggers() { return cashDrawerTriggers; }
    public void setCashDrawerTriggers(String cashDrawerTriggers) { this.cashDrawerTriggers = cashDrawerTriggers; }

    public Boolean getReceiptShareEnabled() { return receiptShareEnabled; }
    public void setReceiptShareEnabled(Boolean receiptShareEnabled) { this.receiptShareEnabled = receiptShareEnabled; }

    public Boolean getReceiptShareWhatsapp() { return receiptShareWhatsapp; }
    public void setReceiptShareWhatsapp(Boolean receiptShareWhatsapp) { this.receiptShareWhatsapp = receiptShareWhatsapp; }

    public Boolean getReceiptShareSms() { return receiptShareSms; }
    public void setReceiptShareSms(Boolean receiptShareSms) { this.receiptShareSms = receiptShareSms; }

    public Boolean getReceiptShareEmail() { return receiptShareEmail; }
    public void setReceiptShareEmail(Boolean receiptShareEmail) { this.receiptShareEmail = receiptShareEmail; }

    public String getDefaultLayout() { return defaultLayout; }
    public void setDefaultLayout(String defaultLayout) { this.defaultLayout = defaultLayout; }

    public Boolean getLayoutHideCategoryPanel() { return layoutHideCategoryPanel; }
    public void setLayoutHideCategoryPanel(Boolean layoutHideCategoryPanel) { this.layoutHideCategoryPanel = layoutHideCategoryPanel; }

    public Boolean getLayoutHideItemsPanel() { return layoutHideItemsPanel; }
    public void setLayoutHideItemsPanel(Boolean layoutHideItemsPanel) { this.layoutHideItemsPanel = layoutHideItemsPanel; }

    public Boolean getLayoutQuickCheckout() { return layoutQuickCheckout; }
    public void setLayoutQuickCheckout(Boolean layoutQuickCheckout) { this.layoutQuickCheckout = layoutQuickCheckout; }

    public String getLayoutHiddenPanelButtons() { return layoutHiddenPanelButtons; }
    public void setLayoutHiddenPanelButtons(String layoutHiddenPanelButtons) { this.layoutHiddenPanelButtons = layoutHiddenPanelButtons; }

    public String getPrintTemplateConfig() { return printTemplateConfig; }
    public void setPrintTemplateConfig(String printTemplateConfig) { this.printTemplateConfig = printTemplateConfig; }

    public String getWalkInCustomerCode() { return walkInCustomerCode; }
    public void setWalkInCustomerCode(String walkInCustomerCode) { this.walkInCustomerCode = walkInCustomerCode; }

    public Boolean getRequireCustomer() { return requireCustomer; }
    public void setRequireCustomer(Boolean requireCustomer) { this.requireCustomer = requireCustomer; }

    public Boolean getAutoPrintReceipt() { return autoPrintReceipt; }
    public void setAutoPrintReceipt(Boolean autoPrintReceipt) { this.autoPrintReceipt = autoPrintReceipt; }

    public java.math.BigDecimal getCashVarianceThreshold() { return cashVarianceThreshold; }
    public void setCashVarianceThreshold(java.math.BigDecimal cashVarianceThreshold) {
        this.cashVarianceThreshold = cashVarianceThreshold;
    }

    public Boolean getRequireTerminalApproval() { return requireTerminalApproval; }
    public void setRequireTerminalApproval(Boolean requireTerminalApproval) { this.requireTerminalApproval = requireTerminalApproval; }

    public Integer getOrphanArchiveDays() { return orphanArchiveDays; }
    public void setOrphanArchiveDays(Integer orphanArchiveDays) { this.orphanArchiveDays = orphanArchiveDays; }

    public Boolean getOperatingHoursEnabled() { return operatingHoursEnabled; }
    public void setOperatingHoursEnabled(Boolean operatingHoursEnabled) { this.operatingHoursEnabled = operatingHoursEnabled; }

    public java.time.LocalTime getOperatingStartTime() { return operatingStartTime; }
    public void setOperatingStartTime(java.time.LocalTime operatingStartTime) { this.operatingStartTime = operatingStartTime; }

    public java.time.LocalTime getOperatingEndTime() { return operatingEndTime; }
    public void setOperatingEndTime(java.time.LocalTime operatingEndTime) { this.operatingEndTime = operatingEndTime; }

    public Integer getBusinessDayExtensionMinutes() { return businessDayExtensionMinutes; }
    public void setBusinessDayExtensionMinutes(Integer businessDayExtensionMinutes) { this.businessDayExtensionMinutes = businessDayExtensionMinutes; }

    public Boolean getBusinessDayWindowEnforcementEnabled() { return businessDayWindowEnforcementEnabled; }
    public void setBusinessDayWindowEnforcementEnabled(Boolean businessDayWindowEnforcementEnabled) { this.businessDayWindowEnforcementEnabled = businessDayWindowEnforcementEnabled; }

    public boolean isBusinessDayScheduleLocked() { return businessDayScheduleLocked; }
    public void setBusinessDayScheduleLocked(boolean businessDayScheduleLocked) { this.businessDayScheduleLocked = businessDayScheduleLocked; }

    public int getBusinessDayScheduleLockingSessionCount() { return businessDayScheduleLockingSessionCount; }
    public void setBusinessDayScheduleLockingSessionCount(int businessDayScheduleLockingSessionCount) { this.businessDayScheduleLockingSessionCount = businessDayScheduleLockingSessionCount; }

    public String getBusinessDayScheduleLockReason() { return businessDayScheduleLockReason; }
    public void setBusinessDayScheduleLockReason(String businessDayScheduleLockReason) { this.businessDayScheduleLockReason = businessDayScheduleLockReason; }

    public Boolean getBusinessDayLoginGateV2Enabled() { return businessDayLoginGateV2Enabled; }
    public void setBusinessDayLoginGateV2Enabled(Boolean businessDayLoginGateV2Enabled) { this.businessDayLoginGateV2Enabled = businessDayLoginGateV2Enabled; }

    public Integer getSessionIdleTimeoutMinutes() { return sessionIdleTimeoutMinutes; }
    public void setSessionIdleTimeoutMinutes(Integer sessionIdleTimeoutMinutes) { this.sessionIdleTimeoutMinutes = sessionIdleTimeoutMinutes; }

    public Integer getSessionMaxDurationHours() { return sessionMaxDurationHours; }
    public void setSessionMaxDurationHours(Integer sessionMaxDurationHours) { this.sessionMaxDurationHours = sessionMaxDurationHours; }

    public Integer getHeartbeatIntervalSeconds() { return heartbeatIntervalSeconds; }
    public void setHeartbeatIntervalSeconds(Integer heartbeatIntervalSeconds) { this.heartbeatIntervalSeconds = heartbeatIntervalSeconds; }

    public Integer getOfflineThresholdMinutes() { return offlineThresholdMinutes; }
    public void setOfflineThresholdMinutes(Integer offlineThresholdMinutes) { this.offlineThresholdMinutes = offlineThresholdMinutes; }

    public Integer getIdleThresholdMinutes() { return idleThresholdMinutes; }
    public void setIdleThresholdMinutes(Integer idleThresholdMinutes) { this.idleThresholdMinutes = idleThresholdMinutes; }

    public Boolean getTerminalAutoArchiveEnabled() { return terminalAutoArchiveEnabled; }
    public void setTerminalAutoArchiveEnabled(Boolean terminalAutoArchiveEnabled) { this.terminalAutoArchiveEnabled = terminalAutoArchiveEnabled; }

    public Integer getTerminalArchiveAfterDays() { return terminalArchiveAfterDays; }
    public void setTerminalArchiveAfterDays(Integer terminalArchiveAfterDays) { this.terminalArchiveAfterDays = terminalArchiveAfterDays; }

    public Boolean getTerminalArchiveNotifyBefore() { return terminalArchiveNotifyBefore; }
    public void setTerminalArchiveNotifyBefore(Boolean terminalArchiveNotifyBefore) { this.terminalArchiveNotifyBefore = terminalArchiveNotifyBefore; }

    public Integer getTerminalArchiveWarningDays() { return terminalArchiveWarningDays; }
    public void setTerminalArchiveWarningDays(Integer terminalArchiveWarningDays) { this.terminalArchiveWarningDays = terminalArchiveWarningDays; }

    public Boolean getRequireSupervisorForDayClose() { return requireSupervisorForDayClose; }
    public void setRequireSupervisorForDayClose(Boolean requireSupervisorForDayClose) { this.requireSupervisorForDayClose = requireSupervisorForDayClose; }

    public Boolean getRequireAdminApprovalForSessionClose() { return requireAdminApprovalForSessionClose; }
    public void setRequireAdminApprovalForSessionClose(Boolean v) { this.requireAdminApprovalForSessionClose = v; }

    public Boolean getRequireAdminApprovalForDayClose() { return requireAdminApprovalForDayClose; }
    public void setRequireAdminApprovalForDayClose(Boolean v) { this.requireAdminApprovalForDayClose = v; }

    public String getPosFunctionAccessMode() { return posFunctionAccessMode; }
    public void setPosFunctionAccessMode(String posFunctionAccessMode) { this.posFunctionAccessMode = posFunctionAccessMode; }

    public String getCreditVoucherExpiryMode() { return creditVoucherExpiryMode; }
    public void setCreditVoucherExpiryMode(String creditVoucherExpiryMode) { this.creditVoucherExpiryMode = creditVoucherExpiryMode; }

    public Integer getCreditVoucherExpiryMonths() { return creditVoucherExpiryMonths; }
    public void setCreditVoucherExpiryMonths(Integer creditVoucherExpiryMonths) { this.creditVoucherExpiryMonths = creditVoucherExpiryMonths; }

    public java.time.LocalDate getCreditVoucherExpiryDate() { return creditVoucherExpiryDate; }
    public void setCreditVoucherExpiryDate(java.time.LocalDate creditVoucherExpiryDate) { this.creditVoucherExpiryDate = creditVoucherExpiryDate; }
}
