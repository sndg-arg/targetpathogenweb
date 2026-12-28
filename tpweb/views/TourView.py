from django.shortcuts import redirect
from django.urls import reverse
from django.views import View


class TourStartView(View):
    """/tour: opens the home page with ?tour=1, which starts the onboarding
    tour (static/js/global/tour.js) from its first step."""

    def get(self, request, *args, **kwargs):
        return redirect(reverse("tpwebapp:index") + "?tour=1")
