from django.urls import path

from .views.ActivityDashboardView import ActivityDashboardView
from .views.UserManagementView import UserManagementView
from .views.ProfileView import ProfileView
from .views.SettingsView import SettingsView
from .views.AssemblyView import AssemblyTargetsView, AssemblyView
from .views.DownloadView import DownloadView
from .views.GenomesView import GenomesView
from .views.IndexView import IndexView
from .views.HealthView import HealthLiveView, HealthPipelineView, HealthReadyView
from .views.ProteinListView import (
    ProteinAdvancedFiltersView,
    ProteinListView,
    FilterValueSuggestionsView,
    ProteinSearchSuggestionsView,
)
from .views.ProteinView import ProteinBindersPanelsView, ProteinView
from .views.MetabolismNetworkView import MetabolismNetworkView, ProteinMetabolicNetworkPageView
from .views.MetabolismPathwayView import (
    MetabolismNetworkExpandView,
    MetabolismNetworkGraphView,
    MetabolismNetworkPageView,
    MetabolismPathwayDetailView,
    MetabolismPathwayView,
)
from .views.StructureExportView import ProteinStructuresExportView, StructureExportView
from .views.StructureRawView import StructureRawView
from .views.StructureView import StructureView
from .views.FormView import FormView
from .views.NewView import NewView
from .views.ProteinBlastView import ProteinBlastView
from .views.MoleculeView import MoleculeView
from .views.ParameterFormView import load_options
from .views.BinderDetailView import BinderDetailView
from .views.FormulaFormView import FormulaFormView
from .views.ValidateExpressionView import validate_expression_view
from .views.DeleteFormulaView import delete_formula_view

# from debug_toolbar.toolbar import debug_toolbar_urls
from .views.CustomParamView import upload_form, uploaded_data, uploaded_data_download
from .views.GenomeUploadView import GenomeUploadView
from .views.DataFileUploadView import DataFileUploadView
from .views.AnnotationExplorerView import AnnotationExplorerView
from .views.DataSourcesView import DataSourcesView
from .views.AboutUsView import AboutUsView
from .views.DesignSystemView import DesignSystemView
from .views.TourView import TourStartView
from .views.AgentChatView import AgentChatSessionDetailView, AgentChatSessionsView, AgentChatView
from .views.RobotsView import RobotsView
from .views.RequestAccessView import RequestAccessView
from .views.SitemapView import SitemapView
from django.conf.urls.static import static
from django.conf import settings


from .admin import *  # noqa: F403 -- runs each admin submodule's admin.site.register() side effect

app_name = "tpwebapp"


urlpatterns = [
    # path("~redirect/", view=user_redirect_view, name="redirect"),
    # path("~update/", view=user_update_view, name="update"),
    # path("<str:username>/", view=user_detail_view, name="detail"),
    # path("",view=login_required(IndexView.as_view()),name="index"),
    path("", view=IndexView.as_view(), name="index"),
    path("robots.txt", view=RobotsView.as_view(), name="robots_txt"),
    path("sitemap.xml", view=SitemapView.as_view(), name="sitemap_xml"),
    path("about/data-sources", view=DataSourcesView.as_view(), name="data_sources"),
    path("about/us", view=AboutUsView.as_view(), name="about_us"),
    path("tour", view=TourStartView.as_view(), name="tour"),
    path("design", view=DesignSystemView.as_view(), name="design_system"),
    path("genome/<str:genome>", view=AssemblyView.as_view(), name="assembly"),
    path(
        "genome/<str:genome>/targets",
        view=AssemblyTargetsView.as_view(),
        name="assembly_targets",
    ),
    path(
        "genome/<str:genome>/metabolism",
        view=MetabolismPathwayView.as_view(),
        name="genome_metabolism",
    ),
    # Network routes are registered BEFORE genome_metabolism_pathway's generic
    # <source>/<external_id> pattern below, since that pattern would otherwise greedily
    # match "network/data" as source="network", external_id="data".
    path(
        "genome/<str:genome>/metabolism/network",
        view=MetabolismNetworkPageView.as_view(),
        name="genome_metabolism_network",
    ),
    path(
        "genome/<str:genome>/metabolism/network/data",
        view=MetabolismNetworkGraphView.as_view(),
        name="genome_metabolism_network_data",
    ),
    path(
        "genome/<str:genome>/metabolism/network/<str:source>/<str:external_id>",
        view=MetabolismNetworkExpandView.as_view(),
        name="genome_metabolism_network_expand",
    ),
    path(
        "genome/<str:genome>/metabolism/<str:source>/<str:external_id>",
        view=MetabolismPathwayDetailView.as_view(),
        name="genome_metabolism_pathway",
    ),
    path(
        "genome/<str:genome>/explore/<str:annotation_kind>",
        view=AnnotationExplorerView.as_view(),
        name="annotation_explorer",
    ),
    path("protein/<int:protein_id>", view=ProteinView.as_view(), name="protein"),
    path(
        "protein/<int:protein_id>/binders-panels",
        view=ProteinBindersPanelsView.as_view(),
        name="protein_binders_panels",
    ),
    path(
        "protein/<int:protein_id>/metabolic-network",
        view=MetabolismNetworkView.as_view(),
        name="protein_metabolic_network",
    ),
    path(
        "protein/<int:protein_id>/metabolic-network/view",
        view=ProteinMetabolicNetworkPageView.as_view(),
        name="protein_metabolic_network_page",
    ),
    path("genome/<str:genome>/proteins", view=ProteinListView.as_view(), name="protein_list"),
    path(
        "genome/<str:genome>/proteins/suggestions",
        view=ProteinSearchSuggestionsView.as_view(),
        name="protein_search_suggestions",
    ),
    path(
        "genome/<str:genome>/proteins/filter-values",
        view=FilterValueSuggestionsView.as_view(),
        name="protein_filter_values",
    ),
    path(
        "genome/<str:genome>/proteins/blast", view=ProteinBlastView.as_view(), name="protein_blast"
    ),
    path(
        "genome/<str:genome>/proteins/advanced-filters",
        view=ProteinAdvancedFiltersView.as_view(),
        name="protein_advanced_filters",
    ),
    path("download", view=DownloadView.as_view(), name="download"),
    path("genomes", view=GenomesView.as_view(), name="genomes_list"),
    path("genomes/upload", view=GenomeUploadView.as_view(), name="genome_upload"),
    path("genomes/upload-file", view=DataFileUploadView.as_view(), name="data_file_upload"),
    path("agent-chat", view=AgentChatView.as_view(), name="agent_chat"),
    path("agent-chat/sessions", view=AgentChatSessionsView.as_view(), name="agent_chat_sessions"),
    path(
        "agent-chat/sessions/<int:conversation_id>",
        view=AgentChatSessionDetailView.as_view(),
        name="agent_chat_session_detail",
    ),
    path("molecule", view=MoleculeView.as_view(), name="molecules"),
    path("structure_raw/<int:struct_id>", view=StructureRawView.as_view(), name="structure_raw"),
    path(
        "structure_export/<int:struct_id>",
        view=StructureExportView.as_view(),
        name="structure_export",
    ),
    path(
        "structure_export/protein/<int:protein_id>",
        view=ProteinStructuresExportView.as_view(),
        name="protein_structures_export",
    ),
    path("load_options/", load_options, name="load_options"),
    path("structure/<int:struct_id>", view=StructureView.as_view(), name="structure"),
    path("binder/<int:binder_id>", view=BinderDetailView.as_view(), name="binder_detail"),
    path("form", view=FormView.as_view(), name="form"),
    path("result/<str:result_id>", view=NewView.as_view(), name="blast_res"),
    path("genome/<str:genome>/formula", view=FormulaFormView, name="formula_form"),
    path("formula/validate-expression/", view=validate_expression_view, name="validate_expression"),
    path(
        "genome/<str:genome>/formula/<int:formula_pk>/delete",
        view=delete_formula_view,
        name="delete_formula",
    ),
    path("genome/<str:genome>/custom-evidence", view=upload_form, name="customparam"),
    path("genome/<str:genome>/uploaded-data", view=uploaded_data, name="uploaded_data"),
    path(
        "genome/<str:genome>/uploaded-data/<int:param_id>.tsv",
        view=uploaded_data_download,
        name="uploaded_data_download",
    ),
    path("health/live", view=HealthLiveView.as_view(), name="health_live"),
    path("health/ready", view=HealthReadyView.as_view(), name="health_ready"),
    path("health/pipeline", view=HealthPipelineView.as_view(), name="health_pipeline"),
    path("activity", view=ActivityDashboardView.as_view(), name="activity_dashboard"),
    path("users", view=UserManagementView.as_view(), name="user_management"),
    path("profile", view=ProfileView.as_view(), name="profile"),
    path("settings", view=SettingsView.as_view(), name="settings"),
    path("access/request", view=RequestAccessView.as_view(), name="request_access"),
] + static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
# if 1:
#    urlpatterns = urlpatterns + debug_toolbar_urls()
