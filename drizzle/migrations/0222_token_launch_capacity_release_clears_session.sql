CREATE OR REPLACE FUNCTION public.token_launch_capacity_release() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM public.release_asset_capacity('token_launch',NEW.id,'Token launch final: '||NEW.status);
 RETURN NEW;
END $$;