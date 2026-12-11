data "azurerm_key_vault_secret" "alert_slack_channel_email" {
  name         = "alert-slack-channel-email"
  key_vault_id = module.key_vaults.com.id
}

module "monitoring" {
  source              = "../_modules/monitoring/"
  location            = local.location
  project             = local.project
  domain              = local.domain
  resource_group_name = azurerm_resource_group.itn_com.name
  io_com_slack_email  = data.azurerm_key_vault_secret.alert_slack_channel_email.value
  appi_id             = data.azurerm_application_insights.common.id
  com_st_id           = module.storage_api_weu.com_st_id
}

resource "azurerm_monitor_metric_alert" "apim_route_not_found" {
  name                = format("[%s-%s] APIM Gateway - Route not found", local.project, local.domain)
  resource_group_name = azurerm_resource_group.itn_com.name
  description         = "The production platform API Management gateway returned HTTP 404 because no operation of the Communications API matched the request. Backend 404 responses are excluded."
  severity            = 1
  enabled             = true
  auto_mitigate       = true

  scopes      = [module.apim.platform_gateway_id]
  frequency   = "PT1M"
  window_size = "PT5M"

  criteria {
    metric_namespace = "Microsoft.ApiManagement/service"
    metric_name      = "Requests"
    aggregation      = "Total"
    operator         = "GreaterThanOrEqual"
    # Above background noise (max 13/5min gateway-wide), far below the 2026-11-30 incident (min 245/5min)
    threshold = 20

    dimension {
      name     = "ApiId"
      operator = "Include"
      values   = [module.apim.communications_api_name]
    }

    dimension {
      name     = "GatewayResponseCode"
      operator = "Include"
      values   = ["404"]
    }

    dimension {
      name     = "LastErrorReason"
      operator = "Include"
      values   = ["OperationNotFound"]
    }
  }

  action {
    action_group_id = module.monitoring.action_group.id
  }
}
