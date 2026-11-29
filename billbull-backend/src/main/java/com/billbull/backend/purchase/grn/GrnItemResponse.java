package com.billbull.backend.purchase.grn;

import java.math.BigDecimal;
import java.util.List;

import com.billbull.backend.purchase.batch.PurchaseBatchLotDraft;
import com.billbull.backend.purchase.serial.PurchaseSerialDraft;

public record GrnItemResponse(
        Long id,
        Long productId,
        String code,
        String name,
        String barcode,
        String image,
        String uom,
        Integer lpoQty,
        Integer received,
        Integer accepted,
        Integer rejected,
        BigDecimal unitCost,
        BigDecimal netCost,
        BigDecimal total,
        BigDecimal discountPercent,
        BigDecimal taxAmt,
        boolean serialEnabled,
        List<PurchaseSerialDraft> serials,
        boolean batch,
        Integer focQty,
        String focUnit,
        String remarks,
        BigDecimal purchaseTax,
        String detailedDesc,
        boolean expiryEnabled,
        boolean fefoEnabled,
        Integer minExpiryDaysForSale,
        List<PurchaseBatchLotDraft> batchLots,
        // Where this line goes: picked bin, resolved preview while unposted, actual bin once posted.
        Long binId,
        String binCode,
        String binName,
        String zoneName,
        String locatorName,
        String binSource) {
}
