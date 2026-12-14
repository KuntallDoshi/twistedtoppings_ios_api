SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'OfferType') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD OfferType NVARCHAR(20) NOT NULL
        CONSTRAINT DF_OffersAndPromos_OfferType DEFAULT N'DISCOUNT';
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'OfferCategory') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD OfferCategory NVARCHAR(20) NOT NULL
        CONSTRAINT DF_OffersAndPromos_OfferCategory DEFAULT N'STANDARD';
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'IsPublic') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD IsPublic BIT NOT NULL
        CONSTRAINT DF_OffersAndPromos_IsPublic DEFAULT 1;
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'OncePerDay') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD OncePerDay BIT NOT NULL
        CONSTRAINT DF_OffersAndPromos_OncePerDay DEFAULT 1;
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'ValidFrom') IS NULL
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos] ADD ValidFrom DATE NULL;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'BuyProductId') IS NULL
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos] ADD BuyProductId INT NULL;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'BuyQuantity') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD BuyQuantity INT NOT NULL
        CONSTRAINT DF_OffersAndPromos_BuyQuantity DEFAULT 1;
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'RewardProductId') IS NULL
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos] ADD RewardProductId INT NULL;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'RewardQuantity') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD RewardQuantity INT NOT NULL
        CONSTRAINT DF_OffersAndPromos_RewardQuantity DEFAULT 1;
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'FreeDelivery') IS NULL
BEGIN
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD FreeDelivery BIT NOT NULL
        CONSTRAINT DF_OffersAndPromos_FreeDelivery DEFAULT 0;
END;

IF COL_LENGTH('TwistedToppings_app.OffersAndPromos', 'TermsAndConditions') IS NULL
    ALTER TABLE [TwistedToppings_app].[OffersAndPromos]
    ADD TermsAndConditions NVARCHAR(500) NULL;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = 'IX_Orders_User_Promo_PaymentDate'
      AND object_id = OBJECT_ID('[TwistedToppings_app].[Orders]')
)
BEGIN
    IF COL_LENGTH('TwistedToppings_app.Orders', 'PaymentVerifiedAt') IS NOT NULL
        CREATE INDEX IX_Orders_User_Promo_PaymentDate
        ON [TwistedToppings_app].[Orders]
           (UserId, PromoCode, PaymentStatus, PaymentVerifiedAt);
    ELSE
        CREATE INDEX IX_Orders_User_Promo_PaymentDate
        ON [TwistedToppings_app].[Orders]
           (UserId, PromoCode, PaymentStatus, CreatedAt);
END;

COMMIT TRANSACTION;
