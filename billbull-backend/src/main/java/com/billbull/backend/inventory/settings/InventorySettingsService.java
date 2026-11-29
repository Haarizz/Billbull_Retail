package com.billbull.backend.inventory.settings;

import java.util.Map;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.billbull.backend.inventory.warehouse.LocationControlMode;

@Service
public class InventorySettingsService {

    private final InventorySettingsRepository repository;

    public InventorySettingsService(InventorySettingsRepository repository) {
        this.repository = repository;
    }

    @Transactional(readOnly = true)
    public InventorySettings getSettings() {
        return repository.findById(1L).orElseGet(() -> {
            InventorySettings defaults = new InventorySettings();
            defaults.setId(1L);
            defaults.setBarcodePrintOnBatchCreate(false);
            defaults.setDefaultLocationControl(LocationControlMode.SYSTEM_DEFAULT);
            return defaults;
        });
    }

    /** Tenant-wide location control, never null. */
    @Transactional(readOnly = true)
    public LocationControlMode getDefaultLocationControl() {
        LocationControlMode mode = getSettings().getDefaultLocationControl();
        return mode != null ? mode : LocationControlMode.SYSTEM_DEFAULT;
    }

    /**
     * Partial update: only the keys present in the body change. A screen that only knows one
     * setting therefore cannot reset the others to their defaults.
     */
    @Transactional
    public InventorySettings saveSettings(Map<String, Object> changes) {
        InventorySettings current = repository.findById(1L).orElseGet(() -> {
            InventorySettings fresh = new InventorySettings();
            fresh.setId(1L);
            return fresh;
        });
        if (changes != null) {
            if (changes.containsKey("barcodePrintOnBatchCreate")) {
                current.setBarcodePrintOnBatchCreate(Boolean.TRUE.equals(changes.get("barcodePrintOnBatchCreate")));
            }
            if (changes.containsKey("defaultLocationControl")) {
                Object raw = changes.get("defaultLocationControl");
                LocationControlMode mode = LocationControlMode.parseOrNull(raw != null ? raw.toString() : null);
                if (mode == null) {
                    throw new IllegalArgumentException("defaultLocationControl must be WAREHOUSE_ONLY, BIN_MANAGED or BIN_DIRECT");
                }
                current.setDefaultLocationControl(mode);
            }
            if (changes.containsKey("receivingAgeAlertDays")) {
                Object raw = changes.get("receivingAgeAlertDays");
                int days;
                try {
                    days = raw instanceof Number n ? n.intValue() : Integer.parseInt(String.valueOf(raw).trim());
                } catch (NumberFormatException ex) {
                    throw new IllegalArgumentException("receivingAgeAlertDays must be a whole number of days");
                }
                if (days < 1 || days > 365) {
                    throw new IllegalArgumentException("receivingAgeAlertDays must be between 1 and 365");
                }
                current.setReceivingAgeAlertDays(days);
            }
        }
        if (current.getDefaultLocationControl() == null) {
            current.setDefaultLocationControl(LocationControlMode.SYSTEM_DEFAULT);
        }
        current.setId(1L);
        return repository.save(current);
    }
}
