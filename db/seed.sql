INSERT INTO auth.users (id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,confirmation_token,recovery_token,email_change,email_change_token_new,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
VALUES
('ad000000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','advertiser-a@example.com',extensions.crypt('DraftAdsOnly-2026!',extensions.gen_salt('bf')),now(),'','','','', '{"provider":"email","providers":["email"]}','{"display_name":"Example advertiser A"}','2026-01-01',now()),
('ad000000-0000-4000-8000-000000000002','00000000-0000-0000-0000-000000000000','authenticated','authenticated','advertiser-b@example.com',extensions.crypt('DraftAdsOnly-2026!',extensions.gen_salt('bf')),now(),'','','','', '{"provider":"email","providers":["email"]}','{"display_name":"Example advertiser B"}','2026-01-02',now()),
('ad000000-0000-4000-8000-000000000003','00000000-0000-0000-0000-000000000000','authenticated','authenticated','ads-reviewer@example.com',extensions.crypt('DraftAdsOnly-2026!',extensions.gen_salt('bf')),now(),'','','','', '{"provider":"email","providers":["email"]}','{"display_name":"Example Seeds reviewer"}','2026-01-03',now())
ON CONFLICT (id) DO NOTHING;
INSERT INTO auth.identities (id,user_id,provider,provider_id,identity_data,created_at,updated_at)
VALUES
(gen_random_uuid(),'ad000000-0000-4000-8000-000000000001','email','ad000000-0000-4000-8000-000000000001','{"sub":"ad000000-0000-4000-8000-000000000001","email":"advertiser-a@example.com"}',now(),now()),
(gen_random_uuid(),'ad000000-0000-4000-8000-000000000002','email','ad000000-0000-4000-8000-000000000002','{"sub":"ad000000-0000-4000-8000-000000000002","email":"advertiser-b@example.com"}',now(),now()),
(gen_random_uuid(),'ad000000-0000-4000-8000-000000000003','email','ad000000-0000-4000-8000-000000000003','{"sub":"ad000000-0000-4000-8000-000000000003","email":"ads-reviewer@example.com"}',now(),now())
ON CONFLICT (provider_id,provider) DO NOTHING;
INSERT INTO public.user_roles(user_id,role) VALUES ('ad000000-0000-4000-8000-000000000003','admin') ON CONFLICT(user_id,role) DO NOTHING;