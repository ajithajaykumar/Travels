import asyncio
from decimal import Decimal
import pyotp
from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import encrypt_mfa_secret, generate_totp_secret, hash_password
from app.db.session import AsyncSessionLocal
from app.models import Destination, Driver, PricingRule, Review, SiteSetting, User, Vehicle

settings = get_settings()


async def seed_database() -> dict[str, str]:
    info: dict[str, str] = {}
    async with AsyncSessionLocal() as db:
        # 1. Pricing Rules (Outstation & Local Hourly)
        rules_data = [
            {
                "name": "Local City Hourly Package",
                "trip_type": "local",
                "multiplier": Decimal("1.000"),
                "min_hours": 4,
                "night_surcharge_pct": Decimal("10.00"),
                "cancellation_window_hours": 6,
            },
            {
                "name": "Outstation Round Trip & One-Way",
                "trip_type": "outstation",
                "multiplier": Decimal("1.000"),
                "min_hours": 8,
                "night_surcharge_pct": Decimal("10.00"),
                "cancellation_window_hours": 12,
            },
        ]
        for r in rules_data:
            exists = await db.scalar(select(PricingRule).where(PricingRule.trip_type == r["trip_type"]))
            if not exists:
                db.add(PricingRule(**r))

        # 2. KGR Travels Fleet (AC & Non-AC 4-Seater & 6-Seater Cars)
        vehicles_data = [
            {
                "slug": "tata-bolt",
                "name": "Tata Bolt",
                "category": "4-Seater Car · AC & Non-AC",
                "tagline": "Compact and comfortable 4-seater Tata Bolt available in AC & Non-AC for local hourly and outstation trips.",
                "passenger_capacity": 4,
                "luggage_capacity": 2,
                "hourly_rate": Decimal("300.00"),
                "daily_rate": Decimal("2000.00"),
                "airport_flat_rate": Decimal("750.00"),
                "per_km_rate": Decimal("12.00"),
                "is_available": True,
                "featured": True,
                "image_url": "/images/car-tata-bolt.webp",
                "gallery_urls": [
                    "/images/car-tata-bolt.webp",
                    "/images/car-maruti-suzuki.webp",
                ],
                "specs": {
                    "powertrain": "AC & Non-AC Available",
                    "cabin": "4-Seater Hatchback",
                    "amenities": ["AC / Non-AC Choice", "Verified Trichy Driver", "Clean Seating"],
                },
                "sort_order": 1,
            },
            {
                "slug": "maruti-suzuki-dzire",
                "name": "Maruti Suzuki",
                "category": "4-Seater Car · AC & Non-AC",
                "tagline": "Dependable 4-seater Maruti Suzuki sedan for smooth family, business, and highway travel in AC or Non-AC.",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": Decimal("350.00"),
                "daily_rate": Decimal("2300.00"),
                "airport_flat_rate": Decimal("850.00"),
                "per_km_rate": Decimal("13.00"),
                "is_available": True,
                "featured": True,
                "image_url": "/images/car-maruti-suzuki.webp",
                "gallery_urls": [
                    "/images/car-maruti-suzuki.webp",
                    "/images/car-suzuki-tour.webp",
                ],
                "specs": {
                    "powertrain": "AC & Non-AC Available",
                    "cabin": "4-Seater Sedan",
                    "amenities": ["AC / Non-AC Choice", "Spacious Boot", "Verified Driver"],
                },
                "sort_order": 2,
            },
            {
                "slug": "suzuki-tour-s",
                "name": "Suzuki Tour S",
                "category": "4-Seater Car · AC & Non-AC",
                "tagline": "Spacious Suzuki Tour S commercial cab built for reliable Tamil Nadu outstation and local hourly trips.",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": Decimal("340.00"),
                "daily_rate": Decimal("2200.00"),
                "airport_flat_rate": Decimal("850.00"),
                "per_km_rate": Decimal("13.00"),
                "is_available": True,
                "featured": True,
                "image_url": "/images/car-suzuki-tour.webp",
                "gallery_urls": [
                    "/images/car-suzuki-tour.webp",
                    "/images/car-toyota-etios.webp",
                ],
                "specs": {
                    "powertrain": "AC & Non-AC Available",
                    "cabin": "4-Seater Tour Sedan",
                    "amenities": ["AC / Non-AC Choice", "Highway Comfort", "FASTag Enabled"],
                },
                "sort_order": 3,
            },
            {
                "slug": "toyota-etios-4-seater",
                "name": "Toyota Etios (4-Seater)",
                "category": "4-Seater Car · AC & Non-AC",
                "tagline": "Extra-legroom 4-seater sedan with generous luggage space, available in both AC and Non-AC.",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": Decimal("360.00"),
                "daily_rate": Decimal("2400.00"),
                "airport_flat_rate": Decimal("900.00"),
                "per_km_rate": Decimal("14.00"),
                "is_available": True,
                "featured": False,
                "image_url": "/images/car-toyota-etios.webp",
                "gallery_urls": [
                    "/images/car-toyota-etios.webp",
                    "/images/car-hyundai-aura.webp",
                ],
                "specs": {
                    "powertrain": "AC & Non-AC Available",
                    "cabin": "4-Seater Comfort Sedan",
                    "amenities": ["AC / Non-AC Choice", "Wide Rear Seat", "Large Boot"],
                },
                "sort_order": 4,
            },
            {
                "slug": "hyundai-aura-4-seater",
                "name": "Hyundai Aura (4-Seater)",
                "category": "4-Seater Car · AC & Non-AC",
                "tagline": "Modern 4-seater city and outstation sedan offering quiet comfort in AC & Non-AC options.",
                "passenger_capacity": 4,
                "luggage_capacity": 3,
                "hourly_rate": Decimal("360.00"),
                "daily_rate": Decimal("2400.00"),
                "airport_flat_rate": Decimal("900.00"),
                "per_km_rate": Decimal("14.00"),
                "is_available": True,
                "featured": False,
                "image_url": "/images/car-hyundai-aura.webp",
                "gallery_urls": [
                    "/images/car-hyundai-aura.webp",
                    "/images/car-tata-bolt.webp",
                ],
                "specs": {
                    "powertrain": "AC & Non-AC Available",
                    "cabin": "4-Seater Executive Sedan",
                    "amenities": ["AC / Non-AC Choice", "USB Charging", "Clean Interiors"],
                },
                "sort_order": 5,
            },
            {
                "slug": "six-seater-family-muv",
                "name": "Innova / Ertiga (6-Seater)",
                "category": "6-Seater Car · AC & Non-AC",
                "tagline": "Spacious 6-seater family car for temple tours, hill stations, and group outstation travel — AC & Non-AC.",
                "passenger_capacity": 6,
                "luggage_capacity": 5,
                "hourly_rate": Decimal("500.00"),
                "daily_rate": Decimal("3400.00"),
                "airport_flat_rate": Decimal("1300.00"),
                "per_km_rate": Decimal("18.00"),
                "is_available": True,
                "featured": True,
                "image_url": "/images/car-six-seater-muv.webp",
                "gallery_urls": [
                    "/images/car-six-seater-muv.webp",
                    "/images/car-toyota-etios.webp",
                ],
                "specs": {
                    "powertrain": "AC & Non-AC Available",
                    "cabin": "6-Seater Family MUV",
                    "amenities": ["AC / Non-AC Choice", "Roof Carrier Option", "Family Comfort"],
                },
                "sort_order": 6,
            },
        ]
        for v in vehicles_data:
            exists = await db.scalar(select(Vehicle).where(Vehicle.slug == v["slug"]))
            if not exists:
                db.add(Vehicle(**v))

        # 3. Popular Outstation Routes from Trichy, Tamil Nadu
        destinations_data = [
            {
                "slug": "trichy-madurai-rameswaram",
                "name": "Trichy → Madurai & Rameswaram",
                "region": "Tamil Nadu · NH38 Temple Circuit",
                "distance_km": 140,
                "estimated_duration": "2h 45m",
                "starting_price": Decimal("2400.00"),
                "summary": "Direct outstation cabs from Chathiram Bus Stand, Trichy to Meenakshi Temple & Rameswaram.",
                "image_url": "/images/route-madurai-rameswaram.webp",
                "sort_order": 1,
            },
            {
                "slug": "trichy-kodaikanal-palani",
                "name": "Trichy → Kodaikanal & Palani",
                "region": "Tamil Nadu · Western Ghats",
                "distance_km": 200,
                "estimated_duration": "4h 15m",
                "starting_price": Decimal("3200.00"),
                "summary": "Experienced ghat-road drivers in 4-seater & 6-seater AC/Non-AC cars for hill station trips.",
                "image_url": "/images/route-kodaikanal-palani.webp",
                "sort_order": 2,
            },
            {
                "slug": "trichy-chennai-pondicherry",
                "name": "Trichy → Chennai & Pondicherry",
                "region": "Tamil Nadu · NH38 / ECR",
                "distance_km": 330,
                "estimated_duration": "5h 45m",
                "starting_price": Decimal("4600.00"),
                "summary": "Comfortable one-way and round-trip highway rides from Trichy to Chennai and Pondicherry.",
                "image_url": "/images/route-chennai-pondicherry.webp",
                "sort_order": 3,
            },
        ]
        for d in destinations_data:
            exists = await db.scalar(select(Destination).where(Destination.slug == d["slug"]))
            if not exists:
                db.add(Destination(**d))

        # 4. Trichy Drivers
        drivers_data = [
            {
                "full_name": "Karthik Sundaram",
                "phone": "+91 93853 94338",
                "license_number": "TN-45-20160088421",
                "languages": "Tamil, English",
                "experience_years": 12,
                "status": "available",
            },
            {
                "full_name": "Murugan Selvam",
                "phone": "+91 93853 94338",
                "license_number": "TN-45-20170044912",
                "languages": "Tamil, English, Hindi",
                "experience_years": 10,
                "status": "available",
            },
            {
                "full_name": "Aravind Natarajan",
                "phone": "+91 93853 94338",
                "license_number": "TN-48-20150077203",
                "languages": "Tamil, English",
                "experience_years": 14,
                "status": "available",
            },
        ]
        for drv in drivers_data:
            exists = await db.scalar(select(Driver).where(Driver.license_number == drv["license_number"]))
            if not exists:
                db.add(Driver(**drv))

        # 5. Customer Reviews
        existing_review = await db.scalar(select(Review).limit(1))
        if not existing_review:
            reviews_data = [
                {
                    "author_name": "Senthil Kumar",
                    "author_title": "Trichy → Madurai Family Trip",
                    "rating": 5,
                    "title": "Prompt pickup near Chathiram Bus Stand",
                    "comment": "Booked the 6-seater car from KGR Travels for our family temple trip. Clean vehicle, polite driver, and fair per-km billing.",
                    "is_published": True,
                },
                {
                    "author_name": "Divya Ramesh",
                    "author_title": "Trichy Local Hourly Ride",
                    "rating": 5,
                    "title": "Very convenient Tata Bolt & Suzuki Tour S",
                    "comment": "Needed a 4-seater cab for local errands across Srirangam and Thillai Nagar. Quick booking and easy tracking on the website.",
                    "is_published": True,
                },
                {
                    "author_name": "Prakash Raj",
                    "author_title": "Trichy → Kodaikanal Outstation",
                    "rating": 4,
                    "title": "Smooth ghat driving & AC comfort",
                    "comment": "Our Maruti Suzuki cab was clean and the AC worked well throughout our weekend trip to Kodaikanal.",
                    "is_published": True,
                },
            ]
            for rev in reviews_data:
                db.add(Review(**rev))

        # 6. Site Settings (KGR Travels, Trichy, Tamil Nadu, INR)
        settings_data = [
            {
                "key": "contact_info",
                "category": "contact",
                "value": {
                    "phone": "+91 93853 94338",
                    "whatsapp": "+919385394338",
                    "email": "bookings@kgrtravels.in",
                    "instagram": "https://instagram.com/kgrtravels.trichy",
                    "instagram_handle": "@kgrtravels.trichy",
                    "headquarters": "Chathiram Bus Stand, Trichy, Tamil Nadu",
                    "locations": ["Chathiram Bus Stand, Trichy, Tamil Nadu"],
                },
            },
            {
                "key": "homepage_content",
                "category": "content",
                "value": {
                    "brand_name": "KGR Travels",
                    "hero_eyebrow": "OUTSTATION & LOCAL HOURLY CABS",
                    "hero_headline": "KGR Travels — AC & Non-AC Rides",
                    "hero_subheadline": "Request a 4-seater or 6-seater cab online and KGR Travels will confirm your trip.",
                    "experiences": [
                        {
                            "title": "Local Hourly City Rides",
                            "subtitle": "Flexible hourly cab packages across Srirangam, Rockfort & Trichy city.",
                            "image": "/images/car-hyundai-aura.webp",
                        },
                        {
                            "title": "Outstation Tamil Nadu Tours",
                            "subtitle": "Reliable highway cabs to Madurai, Rameswaram, Kodaikanal & Chennai.",
                            "image": "/images/route-chennai-pondicherry.webp",
                        },
                        {
                            "title": "AC & Non-AC 4 & 6 Seaters",
                            "subtitle": "Multiple car brands and models maintained cleanly for family and business trips.",
                            "image": "/images/car-tata-bolt.webp",
                        },
                    ],
                },
            },
            {
                "key": "system_settings",
                "category": "system",
                "value": {
                    "currency": "INR",
                    "default_cancellation_hours": 6,
                    "maintenance_mode": False,
                    "booking_auto_notify_admin": True,
                },
            },
        ]
        for s in settings_data:
            exists = await db.scalar(select(SiteSetting).where(SiteSetting.key == s["key"]))
            if not exists:
                db.add(SiteSetting(**s))

        # 7. Bootstrap Super Admin (with MFA enabled)
        if settings.BOOTSTRAP_ADMIN_EMAIL and settings.BOOTSTRAP_ADMIN_PASSWORD:
            admin = await db.scalar(select(User).where(User.email == settings.BOOTSTRAP_ADMIN_EMAIL.lower()))
            if not admin:
                totp_secret = generate_totp_secret()
                admin = User(
                    email=settings.BOOTSTRAP_ADMIN_EMAIL.lower(),
                    full_name=settings.BOOTSTRAP_ADMIN_NAME,
                    phone="+91 93853 94338",
                    password_hash=hash_password(settings.BOOTSTRAP_ADMIN_PASSWORD),
                    role="super_admin",
                    is_active=True,
                    email_verified=True,
                    mfa_enabled=True,
                    mfa_secret_encrypted=encrypt_mfa_secret(totp_secret),
                )
                db.add(admin)
                uri = pyotp.TOTP(totp_secret).provisioning_uri(
                    name=admin.email, issuer_name="KGR Travels"
                )
                info["admin_email"] = admin.email
                info["totp_secret"] = totp_secret
                info["totp_uri"] = uri

        await db.commit()
    return info


if __name__ == "__main__":
    import sys

    result = asyncio.run(seed_database())
    if result and "--print-secrets" in sys.argv:
        print("Bootstrapped Admin Account:")
        for k, v in result.items():
            print(f"  {k}: {v}")
    else:
        print("Database seeded successfully.")
