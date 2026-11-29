package com.billbull.backend.inventory.settings;

import com.billbull.backend.inventory.warehouse.LocationControlMode;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "inventory_settings")
public class InventorySettings {

    @Id
    private Long id = 1L;

    @Column(name = "barcode_print_on_batch_create", nullable = false)
    private boolean barcodePrintOnBatchCreate = false;

    /** Location control for warehouses that do not set their own. Flyway V157. */
    @Enumerated(EnumType.STRING)
    @Column(name = "default_location_control", nullable = false, length = 30)
    private LocationControlMode defaultLocationControl = LocationControlMode.SYSTEM_DEFAULT;

    /** Stock waiting longer than this many days in a RECEIVING bin is overdue for putaway. Flyway V160. */
    @Column(name = "receiving_age_alert_days", nullable = false)
    private int receivingAgeAlertDays = DEFAULT_RECEIVING_AGE_ALERT_DAYS;

    public static final int DEFAULT_RECEIVING_AGE_ALERT_DAYS = 3;

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public boolean isBarcodePrintOnBatchCreate() {
        return barcodePrintOnBatchCreate;
    }

    public void setBarcodePrintOnBatchCreate(boolean barcodePrintOnBatchCreate) {
        this.barcodePrintOnBatchCreate = barcodePrintOnBatchCreate;
    }

    public LocationControlMode getDefaultLocationControl() {
        return defaultLocationControl;
    }

    public void setDefaultLocationControl(LocationControlMode defaultLocationControl) {
        this.defaultLocationControl = defaultLocationControl;
    }

    public int getReceivingAgeAlertDays() {
        return receivingAgeAlertDays;
    }

    public void setReceivingAgeAlertDays(int receivingAgeAlertDays) {
        this.receivingAgeAlertDays = receivingAgeAlertDays;
    }
}
